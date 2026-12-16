"use client";

/**
 * Fixture harness for the playoff page. Not linked from anywhere.
 *
 * The live page needs a finished regular season to be anything but a
 * projection; this draws an invented postseason at three moments, through the
 * same component, so the bracket can be looked at in August.
 */

import { useState } from "react";
import { TopBar } from "@/components/Shell";
import { PlayoffsBoard, type Side } from "@/components/playoffs/Bracket";
import { buildBrackets } from "@/lib/bracket";
import { PLAYOFF_ME, PLAYOFF_STAGES, playoffFixture, type PlayoffStage } from "@/lib/fixtures/playoffs";

export default function PlayoffsPreviewPage() {
  const [stage, setStage] = useState<PlayoffStage>("semis");
  const [side, setSide] = useState<Side>("title");
  const { outlook, rows } = playoffFixture(stage);
  const brackets = buildBrackets(outlook, rows)!;

  return (
    <>
      <TopBar status="live" />
      <div style={{
        padding: "10px clamp(16px, 3vw, 32px)", background: "var(--gold-haze)",
        borderBottom: "1px solid var(--gold-dim)", color: "#7d5a11", fontSize: "var(--t-small)",
      }}>
        <strong>Fixture.</strong> Twelve invented teams, seeded by their numbers.
      </div>
      <main className="page po-page">
        <div className="segmented" style={{ width: "max-content" }}>
          {PLAYOFF_STAGES.map((s) => (
            <button key={s.key} className="segmented__opt" data-on={s.key === stage} onClick={() => setStage(s.key)}>
              {s.label}
            </button>
          ))}
        </div>
        <PlayoffsBoard brackets={brackets} side={side} onSide={setSide} myTeamId={PLAYOFF_ME} crestOf={() => null} />
      </main>
    </>
  );
}
