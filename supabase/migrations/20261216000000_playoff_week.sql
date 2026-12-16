-- ============================================================================
-- The Turd Bowl, and what a playoff week is, for the board.
--
-- 20261215215219 put the bracket into `matchups`. Two things follow from it.
--
-- 1. THE TURD BOWL. The six teams that miss the playoffs (seeds 7–12) play
--    their own bracket, winners advancing, for seventh place:
--
--      week reg+1  7v12, 8v11, 9v10            (already built that way)
--      week reg+2  the best-seeded winner sits out; the other two meet
--      week reg+3  that bye team against the semifinal winner, for 7th
--
--    Turd Bowl games stay `round = 'consolation'` — to the history wall a
--    game outside the title bracket is a consolation game, as in the imported
--    seasons — and say which Turd Bowl round they are in `turd_round`. Teams
--    in neither bracket that week (quarterfinal losers, Turd Bowl losers)
--    still get a game against each other, best seed against worst, as
--    exhibitions with no `turd_round`; with an odd number left over, the
--    lowest seed sits.
--
--    ff_build_playoff_week is restated with that. Week 16 and 17 have not
--    been built, so nothing already played changes; the week-15 consolation
--    games are marked as the Turd Bowl's first round below.
--
-- 2. ff_playoff_week, for the board: each game's round, Turd Bowl round and
--    seeds, plus who is on a bye in either bracket. A second, small call
--    rather than a restatement of ff_scoreboard: ff_scoreboard is polled every
--    fifteen seconds and a round never changes once its week is built, and
--    `scoreboard_carries_the_bench` is still pending with a full restatement
--    of ff_scoreboard in it — whichever ran second would erase the other.
-- ============================================================================

alter table matchups
  add column if not exists turd_round text
    check (turd_round in ('quarterfinal','semifinal','final'));

-- Week 15 was built before the Turd Bowl had a name: its consolation games
-- are exactly the Turd Bowl's first round. Idempotent.
update matchups m
   set turd_round = 'quarterfinal'
  from leagues l
 where l.id = m.league_id
   and m.round = 'consolation' and m.turd_round is null
   and m.week = coalesce((l.settings->>'regular_season_weeks')::int, 14) + 1
   and m.home_seed >= 7 and m.away_seed >= 7;

-- ------------------------------------------------------------ the builder --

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
  tw uuid[];         -- Turd Bowl quarterfinal winners, best seed first
  tbye uuid;         -- the Turd Bowl's bye in its semifinal week
  ts uuid;           -- Turd Bowl semifinal winner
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

    -- Turd Bowl first round: 7v12, 8v11, 9v10.
    if array_length(v_s, 1) = 12 then
      insert into matchups (league_id, week, home_team_id, away_team_id, round, turd_round, home_seed, away_seed)
      values (p_league_id, v_w, v_s[7], v_s[12], 'consolation', 'quarterfinal', 7, 12),
             (p_league_id, v_w, v_s[8], v_s[11], 'consolation', 'quarterfinal', 8, 11),
             (p_league_id, v_w, v_s[9], v_s[10], 'consolation', 'quarterfinal', 9, 10);
      v_made := v_made + 3;
    end if;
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

    -- The Turd Bowl. Its first-round winners, best seed first; the best of
    -- them sits out the semifinal and meets its winner for seventh.
    select array_agg(w order by (v_seed->>w::text)::int) into tw
      from (select case when home_points >= away_points then home_team_id else away_team_id end as w
              from matchups where league_id = p_league_id and week = v_reg + 1
               and turd_round = 'quarterfinal') x;

    if coalesce(array_length(tw, 1), 0) = 3 then
      tbye := tw[1];
      if v_w = v_reg + 2 then
        insert into matchups (league_id, week, home_team_id, away_team_id, round, turd_round, home_seed, away_seed)
        values (p_league_id, v_w, tw[2], tw[3], 'consolation', 'semifinal',
                (v_seed->>tw[2]::text)::int, (v_seed->>tw[3]::text)::int);
        v_made := v_made + 1;
      else
        select case when home_points >= away_points then home_team_id else away_team_id end into ts
          from matchups where league_id = p_league_id and week = v_w - 1 and turd_round = 'semifinal';
        if ts is not null then
          insert into matchups (league_id, week, home_team_id, away_team_id, round, turd_round, home_seed, away_seed)
          values (p_league_id, v_w,
                  case when (v_seed->>tbye::text)::int < (v_seed->>ts::text)::int then tbye else ts end,
                  case when (v_seed->>tbye::text)::int < (v_seed->>ts::text)::int then ts else tbye end,
                  'consolation', 'final',
                  least((v_seed->>tbye::text)::int, (v_seed->>ts::text)::int),
                  greatest((v_seed->>tbye::text)::int, (v_seed->>ts::text)::int));
          v_made := v_made + 1;
        end if;
        tbye := null;  -- nobody sits in the final week
      end if;
    end if;

    -- Everybody else plays an exhibition: whoever has no game this week and
    -- is not the Turd Bowl's bye, best seed against worst.
    select array_agg(t order by (v_seed->>t::text)::int) into c
      from unnest(v_s) t
     where t is distinct from tbye
       and t not in (
         select home_team_id from matchups where league_id = p_league_id and week = v_w
         union select away_team_id from matchups where league_id = p_league_id and week = v_w);

    if coalesce(array_length(c, 1), 0) >= 2 then
      for r in
        select c[k] as a, c[array_length(c, 1) + 1 - k] as b
          from generate_series(1, array_length(c, 1) / 2) k
      loop
        insert into matchups (league_id, week, home_team_id, away_team_id, round, home_seed, away_seed)
        values (p_league_id, v_w, r.a, r.b, 'consolation',
                (v_seed->>r.a::text)::int, (v_seed->>r.b::text)::int);
        v_made := v_made + 1;
      end loop;
    end if;
  end if;

  return v_made;
end $$;

revoke all on function public.ff_build_playoff_week(uuid) from public, anon, authenticated;

-- -------------------------------------------------------- the board's call --

create or replace function public.ff_playoff_week(p_league_id uuid, p_week integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_uid    uuid := auth.uid();
  v_league leagues%rowtype;
  v_reg    int;
  v_games  jsonb;
  v_byes   jsonb := '[]'::jsonb;
begin
  if v_uid is null then raise exception 'sign in required'; end if;

  select * into v_league from leagues where id = p_league_id;
  if not found then raise exception 'league not found'; end if;

  if not exists (select 1 from teams where id = public.ff_seat_team(p_league_id, v_uid))
     and v_league.commissioner_id is distinct from v_uid then
    raise exception 'not a member of this league';
  end if;

  v_reg := coalesce((v_league.settings->>'regular_season_weeks')::int, 14);

  select coalesce(jsonb_object_agg(m.id, jsonb_build_object(
           'round', m.round, 'turd_round', m.turd_round,
           'home_seed', m.home_seed, 'away_seed', m.away_seed)), '{}'::jsonb)
    into v_games
    from matchups m
   where m.league_id = p_league_id and m.week = p_week and m.round <> 'regular';

  -- Byes. In the quarterfinal week, the seeds above the lowest quarterfinal
  -- home seed. In the Turd Bowl's semifinal week, the first-round winner who
  -- is not in the semifinal.
  select coalesce(jsonb_agg(jsonb_build_object(
           'team_id', t.id, 'name', t.name, 'manager_name', t.manager_name,
           'logo_path', t.logo_path, 'seed', ps.seed, 'bracket', b.bracket) order by ps.seed), '[]'::jsonb)
    into v_byes
    from (
      select ps2.team_id, 'winners' as bracket
        from public.ff_playoff_seeds(p_league_id) ps2
       where p_week = v_reg + 1
         and ps2.seed < (select min(home_seed) from matchups
                          where league_id = p_league_id and week = p_week and round = 'quarterfinal')
      union all
      select w, 'turd'
        from (select case when home_points >= away_points then home_team_id else away_team_id end as w
                from matchups where league_id = p_league_id and week = v_reg + 1
                 and turd_round = 'quarterfinal') x
       where p_week = v_reg + 2
         and exists (select 1 from matchups where league_id = p_league_id and week = p_week
                        and turd_round = 'semifinal')
         and w not in (select home_team_id from matchups where league_id = p_league_id and week = p_week
                       union select away_team_id from matchups where league_id = p_league_id and week = p_week)
    ) b
    join public.ff_playoff_seeds(p_league_id) ps on ps.team_id = b.team_id
    join teams t on t.id = b.team_id;

  return jsonb_build_object('week', p_week, 'games', v_games, 'byes', v_byes);
end;
$fn$;

revoke all on function public.ff_playoff_week(uuid, integer) from public, anon;
grant execute on function public.ff_playoff_week(uuid, integer) to authenticated;
