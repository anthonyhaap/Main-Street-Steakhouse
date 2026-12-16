/**
 * A playoff week, as the board needs to read it.
 *
 * `ff_playoff_week` says, for one week, which round each game belongs to,
 * who is seeded where, and who is sitting out on a bye. Everything here turns
 * that into words: the week's title, the line under it, and the one sentence
 * on each card that says what winning it is worth.
 *
 * Pure, and tolerant of absence: a regular-season week, a failed call and a
 * fixture without playoffs all arrive as `null` or an empty `games`, and every
 * function answers "nothing to dress" rather than throwing.
 */

import type { ScoreCard } from "@/lib/scoreboard";

export type Round = "quarterfinal" | "semifinal" | "final" | "third" | "consolation";

export type TurdRound = "quarterfinal" | "semifinal" | "final";

export type PlayoffGame = {
  round: Round;
  /** Set on the consolation games that are the Turd Bowl, the 7–12 bracket for seventh. */
  turd_round?: TurdRound | null;
  home_seed: number | null;
  away_seed: number | null;
};

export type ByeTeam = {
  team_id: string;
  name: string;
  manager_name: string | null;
  logo_path: string | null;
  seed: number;
  /** Which bracket the bye is in. Absent from older payloads: the title bracket. */
  bracket?: "winners" | "turd";
};

/** Shape of ff_playoff_week(league, week). */
export type PlayoffWeek = {
  week: number;
  games: Record<string, PlayoffGame>;
  byes: ByeTeam[];
};

export const isPlayoffWeek = (p: PlayoffWeek | null | undefined): p is PlayoffWeek =>
  !!p && Object.keys(p.games ?? {}).length > 0;

export const gameOf = (p: PlayoffWeek | null | undefined, c: ScoreCard): PlayoffGame | null =>
  p?.games?.[c.id] ?? null;

export const inBracket = (g: PlayoffGame | null) => !!g && g.round !== "consolation";

/** The round's name on a card. */
export function roundName(r: Round, turd?: TurdRound | null): string {
  if (r === "consolation" && turd) {
    return turd === "final" ? "Turd Bowl final" : turd === "semifinal" ? "Turd Bowl semifinal" : "Turd Bowl";
  }
  switch (r) {
    case "quarterfinal": return "Quarterfinal";
    case "semifinal": return "Semifinal";
    case "final": return "Championship";
    case "third": return "Third-place game";
    case "consolation": return "Consolation";
  }
}

/** The bracket's round this week: the final outranks the third-place game. */
function mainRound(p: PlayoffWeek): Round | null {
  const rounds = new Set(Object.values(p.games).map((g) => g.round));
  for (const r of ["final", "semifinal", "quarterfinal"] as Round[]) if (rounds.has(r)) return r;
  return null;
}

/** The week's headline. */
export function weekTitle(p: PlayoffWeek): string {
  switch (mainRound(p)) {
    case "quarterfinal": return "Quarterfinals";
    case "semifinal": return "Semifinals";
    case "final": return "Championship week";
    default: return "Playoffs";
  }
}

/** The line under the headline: what this week is for. */
export function weekLine(p: PlayoffWeek): string {
  switch (mainRound(p)) {
    case "quarterfinal":
      return "Win or go home. Two games, two spots in the semifinals — the top two seeds wait for the winners.";
    case "semifinal":
      return "Four left. Win and you play for the title.";
    case "final":
      return "One game for the Steakhouse title. Everybody else is playing for pride.";
    default:
      return "Win or go home.";
  }
}

/**
 * What a playoff week with no games yet is waiting on. The board used to say
 * "the schedule posts after the draft", which in week 16 is simply wrong.
 */
export function pendingLine(week: number, regularWeeks: number): string | null {
  const n = week - regularWeeks;
  if (n === 1) return "The quarterfinals are set once the regular season is final.";
  if (n === 2) return "The semifinals are set the morning after the quarterfinals finish.";
  if (n === 3) return "The championship is set the morning after the semifinals finish.";
  return null;
}

const seedTag = (n: number | null | undefined) => (n ? `(${n})` : "");

/**
 * One sentence on what winning this game is worth. For a quarterfinal that is
 * a name: the bye team waiting on the other side, because "the winner plays
 * Nacua Matata" lands in a way "advances" does not.
 */
export function stakesLine(g: PlayoffGame, byes: ByeTeam[]): string {
  if (g.round === "consolation" && g.turd_round) {
    switch (g.turd_round) {
      case "quarterfinal": return "Turd Bowl: win and you play on for seventh. Lose and the season is over.";
      case "semifinal": {
        const waiting = byes.find((b) => b.bracket === "turd");
        return waiting
          ? `Turd Bowl: winner gets ${seedTag(waiting.seed)} ${waiting.name} for seventh place.`
          : "Turd Bowl: winner plays for seventh place.";
      }
      case "final": return "The Turd Bowl final. Winner finishes seventh.";
    }
  }
  switch (g.round) {
    case "quarterfinal": {
      // Fixed bracket: 1 waits on 4–5, 2 on 3–6.
      const waiting = byes.find((b) => (b.bracket ?? "winners") === "winners" && b.seed === (g.home_seed === 4 ? 1 : 2));
      return waiting
        ? `Winner gets ${seedTag(waiting.seed)} ${waiting.name} in the semifinals. Loser is done.`
        : "Winner goes to the semifinals. Loser is done.";
    }
    case "semifinal": return "Winner plays for the title. Loser plays for third.";
    case "final": return "Winner takes the Steakhouse title.";
    case "third": return "For third place.";
    case "consolation": return "Exhibition. Counts for nothing.";
  }
}

/**
 * For a team on a bye: who it gets next. Read from this week's quarterfinal
 * cards, so the names are the ones on the board.
 */
export function byeLine(bye: ByeTeam, cards: ScoreCard[], p: PlayoffWeek): string {
  if (bye.bracket === "turd") {
    const semi = cards.find((c) => gameOf(p, c)?.turd_round === "semifinal");
    return semi
      ? `Turd Bowl bye. Gets the winner of ${semi.home.name} vs ${semi.away.name} for seventh.`
      : "Turd Bowl bye. Plays for seventh next week.";
  }
  const feeder = cards.find((c) => {
    const g = gameOf(p, c);
    return g?.round === "quarterfinal" && g.home_seed === (bye.seed === 1 ? 4 : 3);
  });
  if (!feeder) return "On a bye. Plays the winner of a quarterfinal next week.";
  const g = gameOf(p, feeder)!;
  return `On a bye. Gets the winner of ${seedTag(g.home_seed)} ${feeder.home.name} vs ${seedTag(g.away_seed)} ${feeder.away.name}.`;
}
