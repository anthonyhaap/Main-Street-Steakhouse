-- Playoff matchups, built the way ESPN builds them.
--
-- ff_generate_schedule only ever made the regular season, and the bracket
-- lived nowhere but the browser's odds simulation, so week 15 opened empty.
-- This writes the real games, one round at a time, as each week goes final:
--
--   week reg+1  quarterfinals 3v6, 4v5 (1 and 2 on byes)
--   week reg+2  semifinals    1 v winner(4/5), 2 v winner(3/6)
--   week reg+3  final, and the third-place game between the semifinal losers
--
-- The bracket is fixed, not reseeded — the same one bracketFinish in
-- src/lib/playoffs.ts plays out, so the odds and the games agree. Seeds come
-- from the standings sort (wins, a tie as half, then points for), which is
-- ESPN's default for points leagues. A playoff game that ends level goes to
-- the higher seed, ESPN's default, and the higher seed is always home.
--
-- Everyone else keeps playing, as on ESPN: teams out of the bracket meet in
-- consolation games, paired so no two meet twice. They count for nothing.
--
-- Each game carries its round in the vocabulary league_history already uses,
-- so the history wall, titles and rivalry cards read this season's playoffs
-- exactly as they read the imported ones.

alter table matchups
  add column if not exists round text not null default 'regular'
    check (round in ('regular','quarterfinal','semifinal','final','third','consolation')),
  add column if not exists home_seed smallint,
  add column if not exists away_seed smallint;

-- ---------------------------------------------------------- the standings --
-- Restated; the one change is that only regular-season games count.
create or replace view public.standings with (security_invoker = true) as
with results as (
  select m.league_id, m.week, m.home_team_id as team_id, m.home_points as pf, m.away_points as pa
    from matchups m
    join leagues l on l.id = m.league_id
   where public.ff_week_final(l.season, m.week) and m.round = 'regular'
  union all
  select m.league_id, m.week, m.away_team_id, m.away_points, m.home_points
    from matchups m
    join leagues l on l.id = m.league_id
   where public.ff_week_final(l.season, m.week) and m.round = 'regular'
)
select t.league_id,
       t.id as team_id,
       t.name,
       count(*) filter (where r.pf > r.pa and r.pf + r.pa > 0) as wins,
       count(*) filter (where r.pf < r.pa and r.pf + r.pa > 0) as losses,
       count(*) filter (where r.pf = r.pa and r.pf + r.pa > 0) as ties,
       round(coalesce(sum(r.pf), 0), 2) as points_for,
       round(coalesce(sum(r.pa), 0), 2) as points_against,
       t.manager_name
  from teams t
  left join results r on r.team_id = t.id
 group by t.league_id, t.id, t.name, t.manager_name;

-- ----------------------------------------------------------- every game --
-- Restated; a game's round is now stored on it rather than guessed from the
-- week, so a third-place game in the last week is not mistaken for the final.
create or replace function public.ff_all_games(p_league_id uuid)
returns table (
  season integer, week integer, round text,
  home_manager text, away_manager text, home_team text, away_team text,
  home_points numeric, away_points numeric, played boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select h.season, h.week, h.round,
         h.home_manager, h.away_manager, h.home_team, h.away_team,
         h.home_points, h.away_points, true
    from league_history h
   where h.league_id = p_league_id
  union all
  select l.season, m.week,
         -- The game's own round, so the champion lands on the plaque the
         -- night the final is played, the same as an imported one.
         m.round,
         coalesce(th.manager_name, th.name), coalesce(ta.manager_name, ta.name),
         th.name, ta.name,
         m.home_points, m.away_points,
         -- A result, not a score in progress: the week has to be over. Points
         -- alone said "played" the moment one starter's game kicked off.
         (public.ff_week_final(l.season, m.week) and m.home_points + m.away_points > 0)
    from matchups m
    join leagues l  on l.id = m.league_id
    join teams th   on th.id = m.home_team_id
    join teams ta   on ta.id = m.away_team_id
   where m.league_id = p_league_id
$$;

revoke all on function public.ff_all_games(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------ the seeding --

-- The final regular-season table as seeds, 1 first. Same order as the
-- standings page; a dead heat on wins and points falls to team id so the
-- seeding never changes between two calls.
create or replace function public.ff_playoff_seeds(p_league_id uuid)
returns table (team_id uuid, seed int)
language sql
stable
security definer
set search_path = public
as $$
  select s.team_id,
         (row_number() over (order by s.wins + s.ties / 2.0 desc, s.points_for desc, s.team_id))::int
    from public.standings s
   where s.league_id = p_league_id
$$;

revoke all on function public.ff_playoff_seeds(uuid) from public, anon, authenticated;

-- ----------------------------------------------------------- the bracket --

-- Builds whichever playoff week is next and due, and nothing else. Safe to
-- call any number of times: a week already built is left alone, and a week
-- is only built once the week before it is final. Returns games inserted.
create or replace function public.ff_build_playoff_week(p_league_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league leagues%rowtype;
  v_reg    int;
  v_teams  int;
  v_byes   int;
  v_w      int;      -- the week to build
  v_s      uuid[];   -- v_s[n] is seed n
  v_seed   jsonb := '{}'::jsonb;  -- team id -> seed
  v_made   int := 0;
  r        record;
  qa uuid; qb uuid; sa uuid; sb uuid; la uuid; lb uuid;
  c uuid[];
begin
  select * into v_league from leagues where id = p_league_id;
  if not found then raise exception 'league not found'; end if;

  v_reg   := coalesce((v_league.settings->>'regular_season_weeks')::int, 14);
  v_teams := coalesce((v_league.settings->>'playoff_teams')::int, 6);
  v_byes  := coalesce((v_league.settings->>'playoff_byes')::int, 0);

  -- The one format this league plays. Anything else should fail loudly
  -- rather than build a bracket nobody agreed to.
  if v_teams <> 6 or v_byes <> 2 then
    raise exception 'playoff bracket supports 6 teams with 2 byes, league is set to % with %', v_teams, v_byes;
  end if;

  -- Next week without playoff games, if its predecessor is over.
  select coalesce(max(week), v_reg) + 1 into v_w
    from matchups where league_id = p_league_id and round <> 'regular';
  if v_w > v_reg + 3 then return 0; end if;
  if not public.ff_week_final(v_league.season, v_w - 1) then return 0; end if;

  select array_agg(ps.team_id order by ps.seed) into v_s
    from public.ff_playoff_seeds(p_league_id) ps;
  if coalesce(array_length(v_s, 1), 0) < 6 then
    raise exception 'need at least 6 teams to seed a bracket';
  end if;
  for i in 1..array_length(v_s, 1) loop
    v_seed := v_seed || jsonb_build_object(v_s[i]::text, i);
  end loop;

  if v_w = v_reg + 1 then
    -- Quarterfinals. The higher seed is home in every playoff game.
    insert into matchups (league_id, week, home_team_id, away_team_id, round, home_seed, away_seed)
    values (p_league_id, v_w, v_s[3], v_s[6], 'quarterfinal', 3, 6),
           (p_league_id, v_w, v_s[4], v_s[5], 'quarterfinal', 4, 5);
    v_made := 2;
    c := v_s[7:array_length(v_s, 1)];
  else
    -- Winners of last week's games, a level score going to the home side,
    -- which is always the higher seed.
    if v_w = v_reg + 2 then
      select case when home_points >= away_points then home_team_id else away_team_id end,
             case when home_points >= away_points then away_team_id else home_team_id end
        into qa, la
        from matchups where league_id = p_league_id and week = v_w - 1
         and round = 'quarterfinal' and home_seed = 4;
      select case when home_points >= away_points then home_team_id else away_team_id end,
             case when home_points >= away_points then away_team_id else home_team_id end
        into qb, lb
        from matchups where league_id = p_league_id and week = v_w - 1
         and round = 'quarterfinal' and home_seed = 3;
      if qa is null or qb is null then raise exception 'quarterfinals missing for week %', v_w - 1; end if;

      -- 1 meets the 4/5 winner, 2 the 3/6 winner: fixed, never reseeded.
      insert into matchups (league_id, week, home_team_id, away_team_id, round, home_seed, away_seed)
      values (p_league_id, v_w, v_s[1], qa, 'semifinal', 1, (v_seed->>qa::text)::int),
             (p_league_id, v_w, v_s[2], qb, 'semifinal', 2, (v_seed->>qb::text)::int);
      v_made := 2;
    else
      select case when home_points >= away_points then home_team_id else away_team_id end,
             case when home_points >= away_points then away_team_id else home_team_id end
        into sa, la
        from matchups where league_id = p_league_id and week = v_w - 1
         and round = 'semifinal' and home_seed = 1;
      select case when home_points >= away_points then home_team_id else away_team_id end,
             case when home_points >= away_points then away_team_id else home_team_id end
        into sb, lb
        from matchups where league_id = p_league_id and week = v_w - 1
         and round = 'semifinal' and home_seed = 2;
      if sa is null or sb is null then raise exception 'semifinals missing for week %', v_w - 1; end if;

      insert into matchups (league_id, week, home_team_id, away_team_id, round, home_seed, away_seed)
      select p_league_id, v_w, hi, lo, rd, (v_seed->>hi::text)::int, (v_seed->>lo::text)::int
        from (values ('final', sa, sb), ('third', la, lb)) g(rd, a, b)
        cross join lateral (
          select case when (v_seed->>a::text)::int < (v_seed->>b::text)::int then a else b end as hi,
                 case when (v_seed->>a::text)::int < (v_seed->>b::text)::int then b else a end as lo
        ) o;
      v_made := 2;
    end if;

    -- Out of the bracket: the quarterfinal losers, then seeds 7 and down.
    select array_agg(t order by (v_seed->>t::text)::int) into c
      from unnest(v_s) t
     where t not in (
       select home_team_id from matchups where league_id = p_league_id and week = v_w
       union select away_team_id from matchups where league_id = p_league_id and week = v_w);
  end if;

  -- Consolation. With eight teams out (two quarterfinal losers and seeds
  -- 7–12) the pairing below never repeats a game: 7v12 8v11 9v10, then
  -- 1v4 2v3 5v8 6v7 and 1v3 2v4 5v7 6v8 over the sorted list. With any
  -- other count it falls back to best against worst.
  if coalesce(array_length(c, 1), 0) >= 2 then
    for r in
      select a, b from (
        select case
                 when n = 8 and v_w = v_reg + 2 then array[[1,4],[2,3],[5,8],[6,7]]
                 when n = 8 and v_w = v_reg + 3 then array[[1,3],[2,4],[5,7],[6,8]]
               end as plan, n
          from (select array_length(c, 1) as n) z
      ) p
      cross join lateral (
        select c[p.plan[k][1]] as a, c[p.plan[k][2]] as b
          from generate_subscripts(p.plan, 1) k
         where p.plan is not null
        union all
        select c[k], c[p.n + 1 - k]
          from generate_series(1, p.n / 2) k
         where p.plan is null
      ) g
    loop
      insert into matchups (league_id, week, home_team_id, away_team_id, round, home_seed, away_seed)
      values (p_league_id, v_w, r.a, r.b, 'consolation',
              (v_seed->>r.a::text)::int, (v_seed->>r.b::text)::int);
      v_made := v_made + 1;
    end loop;
  end if;

  return v_made;
end $$;

revoke all on function public.ff_build_playoff_week(uuid) from public, anon, authenticated;

-- The commissioner's button: build what is due now instead of waiting on
-- the morning job.
create or replace function public.ff_advance_playoffs(p_league_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.ff_assert_commissioner(p_league_id);
  return public.ff_build_playoff_week(p_league_id);
end $$;

revoke all on function public.ff_advance_playoffs(uuid) from public, anon;
grant execute on function public.ff_advance_playoffs(uuid) to authenticated;

-- Every league, every morning, after stats-settle (09:17 UTC) has put the
-- corrected scores in, so a round is decided on settled points.
create or replace function public.ff_advance_all_playoffs()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare v int := 0; l record;
begin
  for l in select id from leagues loop
    begin
      v := v + public.ff_build_playoff_week(l.id);
    exception when others then
      raise warning 'playoffs for league %: %', l.id, sqlerrm;
    end;
  end loop;
  return v;
end $$;

revoke all on function public.ff_advance_all_playoffs() from public, anon, authenticated;

select cron.schedule('playoffs-advance', '47 9 * * *', 'select public.ff_advance_all_playoffs()');
