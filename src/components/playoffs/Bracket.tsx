"use client";

/**
 * The playoff page: the title bracket, and a switch to the Turd Bowl.
 *
 * Three rounds, left to right on a laptop and top to bottom on a phone. Every
 * slot is a team or says who it will be; every real game opens its matchup.
 * Before week 15 it is the bracket as the standings stand, and says so —
 * which is what makes it worth a tab in November.
 *
 * Presentational only: the brackets arrive built (`@/lib/bracket`), so
 * `/preview/playoffs` draws a whole postseason from a fixture.
 */

import Link from "next/link";
import { Toilet, Trophy } from "lucide-react";
import { Seal } from "@/components/ui";
import type { BracketGame, Brackets, Entrant, Slot } from "@/lib/bracket";

export type Side = "title" | "turd";

export function PlayoffsBoard({ brackets, side, onSide, myTeamId, crestOf }: {
  brackets: Brackets;
  side: Side;
  onSide: (s: Side) => void;
  myTeamId: string | null | undefined;
  crestOf: (teamId: string) => string | null;
}) {
  const b = side === "title" ? brackets.title : brackets.turd;
  const projected = brackets.mode === "projected";

  return (
    <>
      <header className="po-head">
        <span className="eyebrow" data-tone="gold">
          {projected ? "If the season ended today" : side === "title" ? "The bracket" : "Seeds 7–12, for seventh"}
        </span>
        <h1 className="po-head__title">{side === "title" ? "Playoffs" : "Turd Bowl"}</h1>
        <p className="po-head__line">
          {side === "title"
            ? projected
              ? "Six teams in, the top two on byes. Seeded the way the standings sort: record, then points for."
              : "Six teams, three weeks, one title. A tie goes to the higher seed."
            : projected
              ? "Seeds 7 through 12 play their own bracket. Win and you move on; win it all and you finish seventh."
              : "Win and you move on. Win it all and you finish seventh."}
        </p>
      </header>

      <div className="segmented" style={{ width: "max-content" }} role="tablist" aria-label="Which bracket">
        <button className="segmented__opt" role="tab" aria-selected={side === "title"} data-on={side === "title"}
                onClick={() => onSide("title")}>
          Playoffs
        </button>
        <button className="segmented__opt" role="tab" aria-selected={side === "turd"} data-on={side === "turd"}
                onClick={() => onSide("turd")}>
          Turd Bowl
        </button>
      </div>

      {b.winner && <Winner e={b.winner} side={side} crest={crestOf(b.winner.team.id)} />}

      <div className="bk" data-side={side}>
        {b.rounds.map((r) => (
          <section key={r.title} className="bk__round" aria-label={r.title}>
            <div className="bk__round-head">
              <span className="eyebrow" data-tone={r === b.rounds[b.rounds.length - 1] ? "gold" : undefined}>
                {r.title}
              </span>
              <span className="eyebrow">Week {r.week}</span>
            </div>
            {r.games.map((g, i) => (
              <Game key={g.id ?? `${r.title}-${i}`} g={g} myTeamId={myTeamId} crestOf={crestOf} />
            ))}
            {r.byes.map((s, i) => (
              <div key={i} className="bk__bye">
                <Row s={s} myTeamId={myTeamId} crestOf={crestOf} />
                <span className="bk__bye-tag">Bye</span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}

function Winner({ e, side, crest }: { e: Entrant; side: Side; crest: string | null }) {
  return (
    <div className="bk__winner" data-side={side}>
      {side === "title" ? <Trophy size={22} aria-hidden /> : <Toilet size={22} aria-hidden />}
      <Seal name={e.team.name} src={crest} size={40} />
      <div>
        <span className="eyebrow" data-tone={side === "title" ? "gold" : undefined}>
          {side === "title" ? "Champion" : "Seventh place"}
        </span>
        <b className="bk__winner-name">{e.team.name}</b>
        {e.team.manager_name && <i className="bk__winner-who">{e.team.manager_name}</i>}
      </div>
    </div>
  );
}

function Game({ g, myTeamId, crestOf }: {
  g: BracketGame;
  myTeamId: string | null | undefined;
  crestOf: (teamId: string) => string | null;
}) {
  const body = (
    <>
      {(g.label || g.state === "live") && (
        <span className="bk__label">
          {g.label}
          {g.state === "live" && <span className="bk__state" data-state="live">Live</span>}
        </span>
      )}
      <Row s={g.home} myTeamId={myTeamId} crestOf={crestOf} decided={g.state === "final"} />
      <Row s={g.away} myTeamId={myTeamId} crestOf={crestOf} decided={g.state === "final"} />
    </>
  );
  return g.id ? (
    <Link href={`/matchups/${g.id}?week=${g.week}`} className="bk__game" data-state={g.state}
          aria-label={`${slotName(g.home)} against ${slotName(g.away)}, open the matchup`}>
      {body}
    </Link>
  ) : (
    <div className="bk__game" data-state={g.state}>{body}</div>
  );
}

function Row({ s, myTeamId, crestOf, decided = false }: {
  s: Slot;
  myTeamId: string | null | undefined;
  crestOf: (teamId: string) => string | null;
  decided?: boolean;
}) {
  const e = s.entrant;
  if (!e) {
    return (
      <div className="bk__row" data-empty="true">
        <span className="bk__seed" aria-hidden />
        <span className="bk__name">{s.placeholder ?? "TBD"}</span>
      </div>
    );
  }
  const mine = !!myTeamId && e.team.id === myTeamId;
  return (
    <div className="bk__row" data-won={decided ? s.won : undefined} data-mine={mine}>
      <span className="bk__seed num">{e.seed}</span>
      <Seal name={e.team.name} src={crestOf(e.team.id)} mine={mine} size={24} />
      <span className="bk__name">
        <b>{e.team.name}</b>
        <i>{e.team.wins}–{e.team.losses}{Number(e.team.ties) ? `–${e.team.ties}` : ""}</i>
      </span>
      {s.points !== null && <span className="bk__pts num">{Number(s.points).toFixed(1)}</span>}
    </div>
  );
}

const slotName = (s: Slot) => s.entrant?.team.name ?? s.placeholder ?? "TBD";
