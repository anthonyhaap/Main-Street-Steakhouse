"use client";

import { useCallback, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLive } from "@/lib/live";
import { useCrests, useSession } from "@/lib/session";
import { LEAGUE_ID } from "@/lib/config";
import type { Outlook } from "@/lib/types";
import { buildBrackets, type Brackets, type PlayoffRow } from "@/lib/bracket";
import { TopBar } from "@/components/Shell";
import { SkeletonRows } from "@/components/ui";
import { PlayoffsBoard, type Side } from "@/components/playoffs/Bracket";

/**
 * The playoffs, as a place rather than a week.
 *
 * Two reads: the standings page's own `ff_playoff_outlook` — every record and
 * every score, with whether its week is over — and the playoff rows of
 * `matchups`, which carry the rounds and the seeds. `select *` rather than a
 * column list, so a database without the Turd Bowl's column yet still draws
 * the title bracket instead of failing the whole page.
 */
export default function PlayoffsPage() {
  const { ready, team } = useSession();
  const crestOf = useCrests();
  const [side, setSide] = useState<Side>("title");

  // Boxed, because `useLive` starts at null and "not loaded yet" must not read
  // as "not enough teams".
  const fetcher = useCallback(async (): Promise<{ b: Brackets | null }> => {
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("ff_playoff_outlook", { p_league_id: LEAGUE_ID });
    if (error) throw error;
    const o = data as Outlook;
    const { data: rows, error: e2 } = await sb.from("matchups").select("*")
      .eq("league_id", LEAGUE_ID).gt("week", o.regular_season_weeks);
    if (e2) throw e2;
    return { b: buildBrackets(o, (rows ?? []) as PlayoffRow[]) };
  }, []);

  const { data: box, status, error } = useLive<{ b: Brackets | null }>(fetcher, {
    tables: ["matchups"], channel: "playoffs", pollMs: 60000, enabled: ready,
  });

  return (
    <>
      <TopBar status={status} />
      <main className="page po-page">
        {box?.b && (
          <PlayoffsBoard brackets={box.b} side={side} onSide={setSide}
                         myTeamId={team?.id} crestOf={(id) => crestOf(id)} />
        )}
        {box && !box.b && (
          <div className="card"><div className="empty">The bracket fills in once all twelve teams are in.</div></div>
        )}
        {!box && !error && <div className="card"><SkeletonRows n={6} /></div>}
        {!box && error && (
          <div className="card"><div className="empty">The bracket didn&apos;t load.<br />{error}</div></div>
        )}
      </main>
    </>
  );
}
