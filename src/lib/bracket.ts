/**
 * The playoff page's two brackets, built from what the standings page already
 * fetches.
 *
 * Input is the `ff_playoff_outlook` payload (every team's record, every game's
 * score and whether its week is over) plus the playoff rows of `matchups`,
 * which carry the round and the seeds. Output is three rounds a page can draw,
 * with every slot either a team or a sentence saying who it will be.
 *
 * Two modes, one shape:
 *
 *   projected  No playoff game exists yet. The bracket is what it would be if
 *              the season ended today, seeded the way the standings sort.
 *   live       The bracket is in the database. Games are read, not invented;
 *              a round not yet built is drawn from the results that decide it.
 *
 * Both brackets follow `ff_build_playoff_week` exactly:
 *
 *   title      3v6, 4v5 with 1 and 2 on byes; 1 v (4/5), 2 v (3/6), never
 *              reseeded; the final, and a third-place game for the losers.
 *   Turd Bowl  7v12, 8v11, 9v10; the best-seeded winner sits out while the
 *              other two meet; that bye team against the winner, for seventh.
 *
 * A level score goes to the home side, which is always the higher seed.
 * Pure: no clock, no fetch.
 */

import { rankKey } from "@/lib/playoffs";
import type { Outlook, OutlookMatchup, OutlookTeam } from "@/lib/types";

/** A playoff row of `matchups`. `turd_round` is absent until its migration lands. */
export type PlayoffRow = {
  id: string;
  week: number;
  round: string;
  turd_round?: string | null;
  home_team_id: string;
  away_team_id: string;
  home_seed: number | null;
  away_seed: number | null;
};

export type Entrant = { team: OutlookTeam; seed: number };

export type Slot = {
  /** The team, once it is known. */
  entrant: Entrant | null;
  /** Who it will be, while it is not. */
  placeholder: string | null;
  points: number | null;
  won: boolean;
};

export type GameState = "projected" | "upcoming" | "live" | "final";

export type BracketGame = {
  id: string | null;
  week: number;
  /** "Third place" in the title bracket's last round; null for the main game. */
  label: string | null;
  home: Slot;
  away: Slot;
  state: GameState;
};

export type BracketRound = {
  title: string;
  week: number;
  games: BracketGame[];
  byes: Slot[];
};

export type Bracket = {
  rounds: BracketRound[];
  /** The champion, or the seventh-place finisher, once decided. */
  winner: Entrant | null;
};

export type Brackets = {
  mode: "projected" | "live";
  title: Bracket;
  turd: Bracket;
};

/* ----------------------------------------------------------------- seeds -- */

/** The standings order: wins with a tie as half, then points for, then id. */
export function seedTeams(teams: OutlookTeam[]): Entrant[] {
  return teams
    .slice()
    .sort((a, b) =>
      rankKey(b) - rankKey(a)
      || Number(b.points_for) - Number(a.points_for)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((team, i) => ({ team, seed: i + 1 }));
}

/* ----------------------------------------------------------------- build -- */

export function buildBrackets(o: Outlook, rows: PlayoffRow[]): Brackets | null {
  if (o.teams.length < 12) return null;
  const seeds = seedTeams(o.teams);
  const bySeed = (n: number) => seeds[n - 1];
  const byId = new Map(seeds.map((e) => [e.team.id, e]));
  const scores = new Map(o.matchups.map((m) => [m.id, m]));
  const reg = o.regular_season_weeks;
  const live = rows.length > 0;

  const at = (week: number, pred: (r: PlayoffRow) => boolean) =>
    rows.filter((r) => r.week === week && pred(r)).sort((a, b) => (a.home_seed ?? 99) - (b.home_seed ?? 99));

  // ---- a game from a row, or a projected one from two slots --------------
  const fromRow = (r: PlayoffRow, label: string | null = null): BracketGame => {
    const m = scores.get(r.id);
    const state = gameState(m);
    const hp = m ? Number(m.home_points) : null, ap = m ? Number(m.away_points) : null;
    const homeWon = state === "final" && hp !== null && ap !== null && hp >= ap;
    const entrant = (id: string, seed: number | null): Entrant | null => {
      const e = byId.get(id);
      return e ? { team: e.team, seed: seed ?? e.seed } : null;
    };
    return {
      id: r.id, week: r.week, label, state,
      home: { entrant: entrant(r.home_team_id, r.home_seed), placeholder: null,
              points: state === "upcoming" ? null : hp, won: homeWon },
      away: { entrant: entrant(r.away_team_id, r.away_seed), placeholder: null,
              points: state === "upcoming" ? null : ap, won: state === "final" && !homeWon },
    };
  };
  const slot = (e: Entrant | null, placeholder: string | null = null): Slot =>
    ({ entrant: e, placeholder: e ? null : placeholder, points: null, won: false });
  const projected = (week: number, home: Slot, away: Slot, label: string | null = null): BracketGame =>
    ({ id: null, week, label, state: "projected", home, away });

  /** The winner and loser of a decided game; nulls while it is not. */
  const result = (g: BracketGame | undefined): { w: Entrant | null; l: Entrant | null } => {
    if (!g || g.state !== "final") return { w: null, l: null };
    return g.home.won ? { w: g.home.entrant, l: g.away.entrant } : { w: g.away.entrant, l: g.home.entrant };
  };
  const either = (g: BracketGame | undefined, word: "Winner" | "Loser") =>
    g ? `${word} of ${nameOf(g.home)} / ${nameOf(g.away)}` : `${word} TBD`;

  // ---- the title bracket ---------------------------------------------------
  const qfRows = at(reg + 1, (r) => r.round === "quarterfinal");
  const qf = qfRows.length
    ? qfRows.map((r) => fromRow(r))
    : [projected(reg + 1, slot(bySeed(3)), slot(bySeed(6))), projected(reg + 1, slot(bySeed(4)), slot(bySeed(5)))];
  const qf36 = qf.find((g) => g.home.entrant?.seed === 3);
  const qf45 = qf.find((g) => g.home.entrant?.seed === 4);

  const sfRows = at(reg + 2, (r) => r.round === "semifinal");
  const sf = sfRows.length
    ? sfRows.map((r) => fromRow(r))
    : [
        projected(reg + 2, slot(bySeed(1)), slot(result(qf45).w, either(qf45, "Winner"))),
        projected(reg + 2, slot(bySeed(2)), slot(result(qf36).w, either(qf36, "Winner"))),
      ];
  const [sf1, sf2] = sf;

  const fRows = at(reg + 3, (r) => r.round === "final");
  const tRows = at(reg + 3, (r) => r.round === "third");
  const final = fRows.length ? fromRow(fRows[0]) : orderedProjected(reg + 3,
    slot(result(sf1).w, either(sf1, "Winner")), slot(result(sf2).w, either(sf2, "Winner")));
  const third = tRows.length ? fromRow(tRows[0], "Third place") : orderedProjected(reg + 3,
    slot(result(sf1).l, either(sf1, "Loser")), slot(result(sf2).l, either(sf2, "Loser")), "Third place");

  const title: Bracket = {
    rounds: [
      { title: "Quarterfinals", week: reg + 1, games: qf, byes: [slot(bySeed(1)), slot(bySeed(2))] },
      { title: "Semifinals", week: reg + 2, games: sf, byes: [] },
      { title: "Championship", week: reg + 3, games: [final, third], byes: [] },
    ],
    winner: result(final).w,
  };

  // ---- the Turd Bowl -------------------------------------------------------
  const tqfRows = at(reg + 1, (r) => r.turd_round === "quarterfinal"
    // Before the Turd Bowl had a column, its first round was every consolation
    // game in week reg+1 between two non-playoff seeds.
    || (r.turd_round === undefined && r.round === "consolation" && (r.home_seed ?? 0) >= 7));
  const tqf = tqfRows.length
    ? tqfRows.map((r) => fromRow(r))
    : [7, 8, 9].map((s) => projected(reg + 1, slot(bySeed(s)), slot(bySeed(19 - s))));
  const tqfDone = tqf.length === 3 && tqf.every((g) => g.state === "final");
  const tWinners = tqfDone
    ? tqf.map((g) => result(g).w!).sort((a, b) => a.seed - b.seed)
    : [];

  const tsfRows = at(reg + 2, (r) => r.turd_round === "semifinal");
  const tsf = tsfRows.length
    ? fromRow(tsfRows[0])
    : projected(reg + 2,
        slot(tWinners[1] ?? null, "Second-best winner"),
        slot(tWinners[2] ?? null, "Third-best winner"));
  const tBye = slot(tWinners[0] ?? null, "Best-seeded winner");

  const tfRows = at(reg + 3, (r) => r.turd_round === "final");
  const tf = tfRows.length ? fromRow(tfRows[0]) : orderedProjected(reg + 3,
    tBye, slot(result(tsf).w, tsf.state === "projected" && !tsf.home.entrant ? "Semifinal winner" : either(tsf, "Winner")));

  const turd: Bracket = {
    rounds: [
      { title: "First round", week: reg + 1, games: tqf, byes: [] },
      { title: "Semifinal", week: reg + 2, games: [tsf], byes: [tBye] },
      { title: "For seventh", week: reg + 3, games: [tf], byes: [] },
    ],
    winner: result(tf).w,
  };

  return { mode: live ? "live" : "projected", title, turd };
}

/** A projected game with the better seed at home, as the database would build it. */
function orderedProjected(week: number, a: Slot, b: Slot, label: string | null = null): BracketGame {
  const swap = !!a.entrant && !!b.entrant && b.entrant.seed < a.entrant.seed;
  return { id: null, week, label, state: "projected", home: swap ? b : a, away: swap ? a : b };
}

function gameState(m: OutlookMatchup | undefined): GameState {
  if (!m) return "upcoming";
  if (m.played) return "final";
  return Number(m.home_points) + Number(m.away_points) > 0 ? "live" : "upcoming";
}

function nameOf(s: Slot): string {
  return s.entrant ? s.entrant.team.name : s.placeholder ?? "TBD";
}
