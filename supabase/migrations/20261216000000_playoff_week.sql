-- ============================================================================
-- What a playoff week is, for the board.
--
-- 20261215215219 put the bracket into `matchups`: each game carries its round
-- and both seeds. The board reads `ff_scoreboard`, which knows none of that,
-- so week 15 looked like week 9 with fewer games — the consolation tables as
-- real as the quarterfinals and the two byes simply missing.
--
-- This is a second, small call rather than a restatement of ff_scoreboard,
-- for two reasons. ff_scoreboard is polled every fifteen seconds and a round
-- never changes once a week is built, so it would be carrying dead weight on
-- every poll. And `scoreboard_carries_the_bench` is still pending with a full
-- restatement of ff_scoreboard in it: whichever of the two was applied second
-- would quietly erase the other.
--
-- Returns, for one week:
--   games  matchup id -> { round, home_seed, away_seed }
--   byes   the teams in the bracket with no game this week (seeds 1 and 2 in
--          the quarterfinal week), with what the board needs to draw them
--
-- Empty `games` for a regular-season week; the board reads that as "nothing
-- to dress".
--
-- Same membership guard as ff_scoreboard: a seat in the league or the
-- commissioner's chair.
-- ============================================================================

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

  select coalesce(jsonb_object_agg(m.id, jsonb_build_object(
           'round', m.round, 'home_seed', m.home_seed, 'away_seed', m.away_seed)), '{}'::jsonb)
    into v_games
    from matchups m
   where m.league_id = p_league_id and m.week = p_week and m.round <> 'regular';

  -- Byes exist only in the quarterfinal week: the seeds above the lowest
  -- quarterfinal home seed sit out.
  if exists (select 1 from matchups
              where league_id = p_league_id and week = p_week and round = 'quarterfinal') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'team_id', t.id, 'name', t.name, 'manager_name', t.manager_name,
             'logo_path', t.logo_path, 'seed', ps.seed) order by ps.seed), '[]'::jsonb)
      into v_byes
      from public.ff_playoff_seeds(p_league_id) ps
      join teams t on t.id = ps.team_id
     where ps.seed < (select min(home_seed) from matchups
                       where league_id = p_league_id and week = p_week and round = 'quarterfinal');
  end if;

  return jsonb_build_object('week', p_week, 'games', v_games, 'byes', v_byes);
end;
$fn$;

revoke all on function public.ff_playoff_week(uuid, integer) from public, anon;
grant execute on function public.ff_playoff_week(uuid, integer) to authenticated;
