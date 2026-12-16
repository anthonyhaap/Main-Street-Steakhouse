"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLive, useServerClock } from "@/lib/live";
import { useSession } from "@/lib/session";
import { LEAGUE_ID } from "@/lib/config";
import { freshness, slateLine, type Scoreboard as Board } from "@/lib/scoreboard";
import { TopBar } from "@/components/Shell";
import { SkeletonRows, useToast } from "@/components/ui";
import { PullToRefresh } from "@/components/PullToRefresh";
import { Scoreboard } from "@/components/Scoreboard";
import { MatchupTalk } from "@/components/matchup/Talk";
import { Rivalry } from "@/components/matchup/Rivalry";
import { AroundTheHouse } from "@/components/matchup/AroundTheHouse";
import { ScoreTicker } from "@/components/matchup/ScoreTicker";
import { liveCount } from "@/lib/around";
import { scoreCardText, shareOrigin } from "@/lib/share";
import type { WeekRivalries } from "@/lib/history";
import { loadCareerEvents } from "@/lib/sunday-load";
import { rivalrySundays, type CareerEvent } from "@/lib/sundayline";
import { pendingLine, type PlayoffWeek } from "@/lib/playoffweek";

/**
 * The Sunday board.
 *
 * Two things it does that the old page did not. It reads one call —
 * `ff_scoreboard` — instead of three tables, so the projections and game
 * states that make a scoreboard worth watching arrive with the scores rather
 * than not at all. And it never blanks: changing week keeps the week you were
 * looking at on screen, dimmed, until the next one lands, because a skeleton
 * where a score used to be reads as an outage.
 *
 * The poll tightens to fifteen seconds while any game is in progress and
 * relaxes to a minute when the slate is quiet — the same contract the
 * briefing uses, for the same reason.
 */
export default function MatchupsPage() {
  const { ready, league } = useSession();
  const toast = useToast();
  const [week, setWeek] = useState<number | null>(null);

  useEffect(() => {
    if (!ready) return;
    // A clubhouse line about week 11 links here with ?week=11, and the URL
    // saves the round trip. Read from `location` rather than
    // `useSearchParams`, which would opt the whole route out of static
    // rendering for one optional number.
    const asked = Number(new URLSearchParams(window.location.search).get("week"));
    const wanted = Number.isInteger(asked) && asked >= 1
      ? Promise.resolve(asked)
      : supabaseBrowser().rpc("ff_current_week").then(({ data }) => (data as number) ?? 1);
    void wanted.then(setWeek);
  }, [ready]);

  // Fifteen seconds while football is on, a minute when it is not. Realtime
  // still does the real work; this is the net under it. The flag is set where
  // the board lands rather than in an effect watching it — one round trip
  // already knows the answer.
  const [hot, setHot] = useState(false);

  // Board or the whole league. A tab rather than a destination: it is the same
  // Sunday read the other way round, and only ever wanted while the board is
  // already on screen.
  const [tab, setTab] = useState<"board" | "house">("board");

  const fetcher = useCallback(async (): Promise<Board> => {
    const { data, error } = await supabaseBrowser()
      .rpc("ff_scoreboard", { p_league_id: LEAGUE_ID, p_week: week });
    if (error) throw new Error(error.message);
    const board = data as Board;
    setHot((board.games?.in_progress ?? 0) > 0);
    return board;
  }, [week]);

  const { data, status, error, refetch } = useLive<Board>(fetcher, {
    // `league_messages` is on the list so a line said about somebody else's
    // game lights up its count on this screen without a reload.
    tables: ["matchups", "rosters", "nfl_games", "league_messages"],
    channel: "scoreboard",
    pollMs: hot ? 15000 : 60000,
    enabled: ready && week !== null,
  });

  // The week's head-to-head records, fetched once for the whole board rather
  // than once per card. They are all-time numbers: nothing in them can change
  // until a game goes final, so they deliberately sit outside `useLive` and
  // its fifteen-second poll instead of being refetched with the scores.
  // Carried with the week they were fetched for, rather than cleared on the
  // way out: two answers can be in flight at once when somebody taps along the
  // week strip, and the one that lands last is not necessarily the one that
  // was asked for last.
  const [rivalries, setRivalries] = useState<{ week: number; cards: WeekRivalries } | null>(null);
  useEffect(() => {
    if (!ready || week === null) return;
    let live = true;
    const asked = week;
    void supabaseBrowser()
      .rpc("ff_rivalries_for_week", { p_league_id: LEAGUE_ID, p_week: asked })
      // A failure here is silent on purpose. The record is the best line on
      // the card and the least important thing on it; a scoreboard that
      // refused to show scores because it could not remember 2023 would have
      // its priorities backwards.
      .then(({ data }) => {
        if (live) setRivalries({ week: asked, cards: (data as WeekRivalries) ?? {} });
      });
    return () => { live = false; };
  }, [ready, week]);

  // Rounds, seeds and byes. Fetched once per week, outside the poll: a round
  // never changes once the week is built, and the board polls every fifteen
  // seconds on a Sunday. Carried with its week, like the rivalries. A failure
  // is a regular-looking board, never a broken one.
  const [playoffs, setPlayoffs] = useState<PlayoffWeek | null>(null);
  const regularWeeks = Number((league?.settings as { regular_season_weeks?: number })?.regular_season_weeks ?? 14);
  useEffect(() => {
    if (!ready || week === null || week <= regularWeeks) return;
    let live = true;
    void supabaseBrowser()
      .rpc("ff_playoff_week", { p_league_id: LEAGUE_ID, p_week: week })
      .then(({ data }) => { if (live) setPlayoffs((data as PlayoffWeek) ?? null); });
    return () => { live = false; };
  }, [ready, week, regularWeeks]);

  // Every stored lead change, comeback and monster game, for the rivalry
  // cards' Sunday line. All-time, so not per week; but unlike the records it
  // moves during the games, so it rides the same realtime signal as the board.
  // A failure is simply no line.
  const careerFetcher = useCallback(() => loadCareerEvents(supabaseBrowser()), []);
  const { data: career } = useLive<CareerEvent[]>(careerFetcher, {
    tables: ["sunday_events"], channel: "matchups-career", pollMs: hot ? 60000 : 300000, enabled: ready,
  });

  // `useLive` refetches on mount, on a row change, on reconnect and on a
  // timer — none of which is "the reader asked for a different week". Its
  // `refetch` keeps one identity across a fetcher change on purpose, so the
  // week has to ask for itself or the new one waits on the next poll.
  useEffect(() => {
    if (ready && week !== null) void refetch();
  }, [week, ready, refetch]);

  // `useLive` holds the last board it fetched, so a week change never blanks
  // the screen. It does mean that for a beat the board on screen is the week
  // you just left — so say so, and dim it, rather than letting a stale score
  // sit under a new week's number.
  const shown = data;
  const stale = !!shown && week !== null && shown.week !== week;

  // Server time, the same as every clock in the app: a phone forty seconds
  // fast must not read a kickoff as already gone. Until the first tick, the
  // board's own timestamp stands in.
  const { serverNow, synced } = useServerClock();
  const [now, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow(synced ? serverNow() : Date.now()), 1000);
    return () => clearInterval(id);
  }, [synced, serverNow]);

  /**
   * Send a card to the chat.
   *
   * The share sheet where there is one, the clipboard where there is not —
   * a desktop browser has no sheet, and silently doing nothing is worse than
   * either. The link carries the opengraph image, so the chat renders the card
   * rather than a bare URL.
   */
  const share = useCallback(async (card: Parameters<typeof scoreCardText>[0]) => {
    if (!shown) return;
    const text = scoreCardText(card, league?.name ?? "Main Street Steakhouse", shown.week, shareOrigin());
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text);
      toast("ok", "Copied. Paste it in the chat.");
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") toast("error", "Couldn't open the share sheet.");
    }
  }, [shown, league?.name, toast]);

  const clock = now || (shown ? new Date(shown.now).getTime() : 0);
  const weeks = regularWeeks + 3;
  const shownPlayoffs = shown && playoffs?.week === shown.week ? playoffs : null;

  return (
    <>
      <TopBar status={status} />
      {shown && shown.matchups.length > 1 && <ScoreTicker board={shown} />}
      <PullToRefresh onRefresh={refetch}>
        <main className="page sb-board">
          <div className="scroll" style={{ overflowX: "auto", overflowY: "hidden", paddingBottom: 2 }}>
            <div className="segmented" style={{ width: "max-content" }}>
              {Array.from({ length: weeks }, (_, i) => i + 1).map((w) => (
                <button key={w} className="segmented__opt num" data-on={w === week} data-playoff={w > regularWeeks}
                        title={w > regularWeeks ? "Playoffs" : undefined} onClick={() => setWeek(w)}>
                  {w}
                </button>
              ))}
            </div>
          </div>

          {shown && (
            <div className="sb-slate">
              <p>{stale ? `Loading week ${week}…` : slateLine(shown.games, clock)}</p>
              {/* Provenance, always. A number with a timestamp on it is
                  forgiven; the same number without one is a bug report. */}
              <span className="sb-slate__fresh">
                Scores <b>{freshness(shown.stats_updated_at, clock)}</b>
                {shown.projections_updated_at && ` · projections ${freshness(shown.projections_updated_at, clock)}`}
                {" · "}<Link href={`/sunday?week=${shown.week}`}>Game center</Link>
              </span>
            </div>
          )}

          {!shown && !error && <div className="card"><SkeletonRows n={6} /></div>}

          {!shown && error && (
            <div className="card">
              <div className="empty">
                The board didn&apos;t load.<br />{error}
                <div style={{ marginTop: "var(--s4)" }}>
                  <button className="btn" onClick={() => void refetch()}>Try again</button>
                </div>
              </div>
            </div>
          )}

          {shown && shown.matchups.length === 0 && (
            <div className="card">
              <div className="empty">
                No matchups for week {shown.week} yet.<br />
                {pendingLine(shown.week, regularWeeks) ?? "The schedule posts after the draft."}
              </div>
            </div>
          )}

          {shown && shown.matchups.length > 0 && (
            <div className="segmented" style={{ width: "max-content", marginBottom: "var(--s4)" }}>
              <button className="segmented__opt" data-on={tab === "board"} onClick={() => setTab("board")}>
                The board
              </button>
              <button className="segmented__opt" data-on={tab === "house"} onClick={() => setTab("house")}>
                Around the house
                {liveCount(shown) > 0 && <span className="seg__live" aria-label="games on now" />}
              </button>
            </div>
          )}

          {shown && shown.matchups.length > 0 && tab === "house" && (
            <div style={{ opacity: stale ? 0.55 : 1, transition: "opacity .2s var(--ease)" }}>
              <AroundTheHouse board={shown} />
            </div>
          )}

          {shown && shown.matchups.length > 0 && tab === "board" && (
            // Grid, with the page's own gap: Scoreboard returns the hero card
            // and "Around the room" as siblings, and this div is the only
            // thing standing between them and .page's gap. Without its own
            // gap, the two touch — the div's own box doesn't inherit .page's.
            // /preview/matchups skips this wrapper entirely and gets the gap
            // straight from .page, which is the behavior to match here too.
            <div style={{
              opacity: stale ? 0.55 : 1, transition: "opacity .2s var(--ease)",
              display: "grid", gap: "clamp(var(--s4), 2.2vw, var(--s5))",
            }}>
              <Scoreboard
                board={shown}
                playoffs={shownPlayoffs}
                now={clock}
                talk={(c) => <MatchupTalk card={c} now={clock} onPosted={refetch} />}
                onShare={(c) => void share(c)}
                rivalry={(c) => {
                  // The board on screen and the records must be the same week,
                  // or a dimmed stale board would carry live records for a
                  // week it is not showing.
                  if (!rivalries || rivalries.week !== shown.week) return null;
                  const card = rivalries.cards[c.id];
                  if (!card) return null;
                  // Whose side of the record to write it from — resolved the
                  // same way the server named the two managers, so a team with
                  // no manager name set still matches.
                  const mine = shown.my_team_id === c.home.team_id ? c.home
                    : shown.my_team_id === c.away.team_id ? c.away : null;
                  return <Rivalry card={card} me={mine && (mine.manager_name?.trim() || mine.name)}
                    sundays={rivalrySundays(career ?? [], c.home.team_id, c.away.team_id)} />;
                }}
              />
            </div>
          )}
        </main>
      </PullToRefresh>
    </>
  );
}
