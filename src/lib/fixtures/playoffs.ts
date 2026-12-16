/**
 * An invented postseason for `/preview/playoffs`, at three moments: November
 * (no bracket yet, so it is the standings' bracket), the week-16 Sunday (the
 * first round done, the semifinals on) and the morning after it is all over.
 *
 * Twelve teams whose seeds are their numbers: t1 is the 1 seed. The rows are
 * the ones `ff_build_playoff_week` would have written for these results.
 */

import type { Outlook, OutlookMatchup, OutlookTeam } from "@/lib/types";
import type { PlayoffRow } from "@/lib/bracket";

export type PlayoffStage = "projected" | "semis" | "done";

export const PLAYOFF_STAGES: { key: PlayoffStage; label: string }[] = [
  { key: "projected", label: "November" },
  { key: "semis", label: "Semifinal Sunday" },
  { key: "done", label: "It's over" },
];

const NAMES = [
  "Prime Cut", "Dry Aged Dynasty", "The Porterhouse", "Gridiron Butchers", "Wagyu Warriors", "Bone-In Bandits",
  "Tomahawk Club", "Ribeye Rebellion", "Flank Steak Fury", "Skirt Chasers", "Chuck Norris Roast", "Ground Round",
];
const MANAGERS = ["Marcus", "Dev", "Ray", "Anthony", "Nate", "Tom", "Luis", "Sam", "Jo", "Kai", "Bo", "Eli"];
export const PLAYOFF_ME = "t3";

const team = (i: number): OutlookTeam => ({
  id: `t${i + 1}`, name: NAMES[i], manager_name: MANAGERS[i],
  wins: 11 - Math.floor(i * 0.8), losses: 3 + Math.floor(i * 0.8), ties: 0,
  points_for: 1900 - i * 25, points_against: 1700, scores: [], proj_ppg: 120,
});

type G = [id: string, week: number, round: string, turd: string | null, home: number, away: number, hp: number, ap: number, played: boolean];

const GAMES: Record<PlayoffStage, G[]> = {
  projected: [],
  semis: [
    ["q1", 15, "quarterfinal", null, 3, 6, 131.2, 118.4, true],
    ["q2", 15, "quarterfinal", null, 4, 5, 102.6, 120.9, true],
    ["c1", 15, "consolation", "quarterfinal", 7, 12, 99.1, 104.3, true],
    ["c2", 15, "consolation", "quarterfinal", 8, 11, 125.0, 97.2, true],
    ["c3", 15, "consolation", "quarterfinal", 9, 10, 110.4, 88.8, true],
    ["s1", 16, "semifinal", null, 1, 5, 64.3, 71.0, false],
    ["s2", 16, "semifinal", null, 2, 3, 80.2, 58.9, false],
    ["c4", 16, "consolation", "semifinal", 9, 12, 41.0, 52.5, false],
  ],
  done: [],
};
GAMES.done = [
  ...GAMES.semis.slice(0, 5),
  ["s1", 16, "semifinal", null, 1, 5, 120.3, 128.0, true],
  ["s2", 16, "semifinal", null, 2, 3, 133.2, 101.9, true],
  ["c4", 16, "consolation", "semifinal", 9, 12, 97.0, 115.5, true],
  ["f1", 17, "final", null, 2, 5, 140.6, 122.1, true],
  ["t1", 17, "third", null, 1, 3, 111.0, 109.4, true],
  ["c5", 17, "consolation", "final", 8, 12, 92.4, 108.7, true],
];

export function playoffFixture(stage: PlayoffStage): { outlook: Outlook; rows: PlayoffRow[] } {
  const teams = Array.from({ length: 12 }, (_, i) => team(i));
  const games = GAMES[stage];
  const matchups: OutlookMatchup[] = games.map(([id, week, , , h, a, hp, ap, played]) => ({
    id, week, home_team_id: `t${h}`, away_team_id: `t${a}`, home_points: hp, away_points: ap, played,
  }));
  const rows: PlayoffRow[] = games.map(([id, week, round, turd, h, a]) => ({
    id, week, round, turd_round: turd, home_team_id: `t${h}`, away_team_id: `t${a}`, home_seed: h, away_seed: a,
  }));
  return {
    outlook: {
      week: stage === "projected" ? 12 : stage === "semis" ? 16 : 18,
      regular_season_weeks: 14, playoff_teams: 6, playoff_byes: 2,
      teams, matchups, generated_at: "2026-12-20T18:00:00Z",
    },
    rows,
  };
}
