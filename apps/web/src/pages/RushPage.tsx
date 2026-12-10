import { LANGUAGE_LABELS, isLanguage } from "@code-wars/shared";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Avatar } from "../components/Avatar";
import { Button } from "../components/ui";
import type { RushPlayer, RushRound, RushState } from "../lib/api";
import { UnratedBadge } from "../rooms/parts";
import { useRush, type RushPhase, type RushView } from "../rush/useRush";

const seconds = (ms: number) => Math.max(0, Math.ceil(ms / 1000));

function languageLabel(language: string): string {
  return isLanguage(language) ? LANGUAGE_LABELS[language].split(" (")[0]! : language;
}

/** Scores and the round counter, pinned at the top. */
function ScoreBar({ state, phase }: { state: RushState; phase: RushPhase }) {
  const [you, rival] = state.players as [RushPlayer, RushPlayer];
  const round = "round" in phase ? phase.round : phase.kind === "ready" ? 0 : state.match.rounds;
  return (
    <section
      aria-label="Score"
      className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 border border-line bg-panel px-3 py-2"
    >
      <div className="flex min-w-0 items-center gap-2">
        <Avatar id={you.avatar} size={34} frame="#22E6FF" decorative />
        <div className="min-w-0">
          <p className="m-0 truncate text-xs text-muted">{you.username}</p>
          <p
            className="text-glow-you m-0 font-display text-2xl leading-none font-bold text-you"
            aria-label={`Your score ${you.score}`}
          >
            {you.score}
          </p>
        </div>
      </div>
      <p className="m-0 text-center font-mono text-xs text-muted">
        {round > 0 ? (
          <>
            ROUND
            <span className="block font-display text-lg font-bold text-ink">
              {round}/{state.match.rounds}
            </span>
          </>
        ) : (
          "VS"
        )}
      </p>
      <div className="flex min-w-0 items-center justify-end gap-2 text-right">
        <div className="min-w-0">
          <p className="m-0 truncate text-xs text-muted">{rival.username}</p>
          <p
            className="text-glow-rival m-0 font-display text-2xl leading-none font-bold text-rival"
            aria-label={`${rival.username}'s score ${rival.score}`}
          >
            {rival.score}
          </p>
        </div>
        <Avatar id={rival.avatar} size={34} frame="#FF2E9A" decorative />
      </div>
    </section>
  );
}

/** The time left to answer, as a draining bar. */
function TimerBar({ leftMs, totalMs }: { leftMs: number; totalMs: number }) {
  const share = Math.max(0, Math.min(1, leftMs / totalMs));
  const urgent = leftMs <= 3000;
  return (
    <div
      role="timer"
      aria-label={`${seconds(leftMs)} seconds left`}
      className="flex items-center gap-2"
    >
      <div className="h-2 flex-1 overflow-hidden bg-line">
        <div
          className={`h-2 origin-left transition-transform duration-200 ease-linear ${urgent ? "bg-rival" : "bg-rush"}`}
          style={{ transform: `scaleX(${share})` }}
        />
      </div>
      <span
        className={`w-8 text-right font-mono text-sm font-bold ${urgent ? "text-rival" : "text-rush"}`}
      >
        {seconds(leftMs)}s
      </span>
    </div>
  );
}

function CodeCard({ round }: { round: RushRound }) {
  return (
    <section aria-label="Code" className="border border-line bg-panel-deep">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="font-mono text-xs tracking-widest text-rush uppercase">
          {languageLabel(round.language)}
        </span>
        <span className="font-mono text-[11px] text-muted uppercase">{round.difficulty}</span>
      </div>
      <pre className="m-0 overflow-x-auto px-3 py-3 font-mono text-[15px] leading-relaxed text-ink">
        <code>{round.code}</code>
      </pre>
    </section>
  );
}

function OptionButton({
  text,
  index,
  round,
  open,
  onPick,
}: {
  text: string;
  index: number;
  round: RushRound;
  open: boolean;
  onPick: (index: number) => void;
}) {
  const picked = round.yourChoice === index;
  const known = round.answer !== null;
  const right = known && round.answer === index;
  const wrongPick = known && picked && !right;
  const rivalPicked = round.revealed && round.rivalChoice === index;
  const locked = !open || round.yourChoice !== null;

  const look = right
    ? "border-[#5CF2C2] bg-[#5CF2C2]/15 text-ink"
    : wrongPick
      ? "border-rival bg-rival/15 text-ink"
      : picked
        ? "border-rush bg-rush/15 text-ink"
        : locked
          ? "border-line bg-panel text-muted"
          : "border-line-strong bg-panel text-ink hover:border-rush active:scale-[0.98]";

  return (
    <button
      type="button"
      disabled={locked}
      aria-pressed={picked}
      onClick={() => onPick(index)}
      className={`relative flex min-h-16 w-full cursor-pointer items-center justify-center border-2 px-3 py-3 text-center font-mono text-lg whitespace-pre-wrap transition disabled:cursor-default ${look}`}
    >
      <span className="sr-only">
        {`Option ${index + 1}: `}
        {right ? "right answer, " : ""}
        {picked ? "your pick, " : ""}
        {rivalPicked ? "rival's pick, " : ""}
      </span>
      {text}
      {picked || rivalPicked ? (
        <span aria-hidden="true" className="absolute top-1 right-1 flex gap-1">
          {picked ? (
            <span className="bg-you px-1 font-display text-[10px] font-bold text-ground">YOU</span>
          ) : null}
          {rivalPicked ? (
            <span className="bg-rival px-1 font-display text-[10px] font-bold text-ground">
              RIVAL
            </span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
}

/** One line under the options: how your answer went, and what the rival is doing. */
function RoundStatus({
  round,
  rival,
  open,
}: {
  round: RushRound;
  rival: RushPlayer;
  open: boolean;
}) {
  const mine =
    round.yourChoice === null
      ? open
        ? null
        : { text: "Too slow · 0", color: "text-muted" }
      : round.yourPoints === null
        ? { text: "Locked in…", color: "text-rush" }
        : round.yourPoints > 0
          ? { text: `Correct! +${round.yourPoints}`, color: "text-[#5CF2C2]" }
          : { text: "Wrong · 0", color: "text-rival" };

  const theirs = round.revealed
    ? round.rivalChoice === null
      ? `${rival.username} missed it`
      : (round.rivalPoints ?? 0) > 0
        ? `${rival.username} +${round.rivalPoints}`
        : `${rival.username} got it wrong`
    : round.rivalAnswered
      ? `${rival.username} answered`
      : `${rival.username} is thinking…`;

  return (
    <div className="flex min-h-7 items-center justify-between gap-3 font-mono text-sm">
      <span role="status" className={`font-bold ${mine?.color ?? ""}`}>
        {mine?.text ?? ""}
      </span>
      <span className="truncate text-rival">{theirs}</span>
    </div>
  );
}

function GetReady({ state, leftMs }: { state: RushState; leftMs: number }) {
  const [you, rival] = state.players as [RushPlayer, RushPlayer];
  return (
    <section
      aria-label="Get ready"
      className="flex flex-1 flex-col items-center justify-center gap-5 py-6 text-center"
    >
      <p className="m-0 font-display text-sm tracking-[0.3em] text-rush uppercase">Output Rush</p>
      <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-2">
        <div className="flex min-w-0 flex-col items-center gap-1">
          <Avatar id={you.avatar} size={64} frame="#22E6FF" decorative />
          <span className="max-w-full truncate font-display font-bold">{you.username}</span>
          <span className="font-mono text-xs text-muted">{you.ratingBefore}</span>
        </div>
        <span className="font-display text-4xl font-bold italic">VS</span>
        <div className="flex min-w-0 flex-col items-center gap-1">
          <Avatar id={rival.avatar} size={64} frame="#FF2E9A" decorative />
          <span className="max-w-full truncate font-display font-bold">{rival.username}</span>
          <span className="font-mono text-xs text-muted">{rival.ratingBefore}</span>
        </div>
      </div>
      <p
        role="timer"
        aria-label={`Starting in ${seconds(leftMs)} seconds`}
        className="text-glow-rush m-0 font-display text-8xl leading-none font-bold text-rush"
      >
        {seconds(leftMs)}
      </p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm text-soft">
        <li>{state.match.rounds} rounds · tap what the code prints</li>
        <li>Right: 100 points + up to 100 for speed</li>
        <li>"Error" means it doesn't compile or it crashes</li>
      </ul>
      {state.match.isRated ? null : <UnratedBadge />}
    </section>
  );
}

function Result({ state }: { state: RushState }) {
  const [you, rival] = state.players as [RushPlayer, RushPlayer];
  const result = you.result ?? "draw";
  const title = result === "win" ? "Victory" : result === "loss" ? "Defeat" : "Draw";
  const color =
    result === "win"
      ? "text-you text-glow-you"
      : result === "loss"
        ? "text-rival text-glow-rival"
        : "text-ink";
  const delta = you.ratingAfter !== null ? you.ratingAfter - you.ratingBefore : 0;
  const forfeit = state.match.finishReason === "forfeit";
  const home = state.match.isRated ? "/arena?mode=rush" : "/arena?mode=rush&with=friend";

  return (
    <section aria-label="Result" className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-1 pt-2 text-center">
        <h1 className={`m-0 font-display text-6xl font-bold uppercase italic ${color}`}>{title}</h1>
        {forfeit ? (
          <p className="m-0 text-sm text-muted">
            {result === "win" ? `${rival.username} left the match.` : "You left the match."}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-2 border border-line bg-panel">
        {[you, rival].map((p) => (
          <div
            key={p.userId}
            className={`flex min-w-0 flex-col items-center gap-1 px-2 py-4 ${p.isYou ? "shadow-[inset_0_-3px_0_#22E6FF]" : "shadow-[inset_0_-3px_0_#FF2E9A]"}`}
          >
            <Avatar id={p.avatar} size={48} frame={p.isYou ? "#22E6FF" : "#FF2E9A"} decorative />
            <span className="max-w-full truncate font-display font-bold">{p.username}</span>
            <span
              className={`font-display text-4xl font-bold ${p.isYou ? "text-you" : "text-rival"}`}
            >
              {p.score}
            </span>
            <span className="font-mono text-xs text-muted">
              {p.correct ?? 0}/{state.rounds.length} right
            </span>
          </div>
        ))}
      </div>

      {state.match.isRated ? (
        <p className="m-0 text-center font-mono text-soft">
          Rush Points {you.ratingBefore} → <b className="text-rush">{you.ratingAfter}</b>{" "}
          <span className={delta >= 0 ? "text-[#5CF2C2]" : "text-rival"}>
            ({delta >= 0 ? "+" : ""}
            {delta})
          </span>
        </p>
      ) : (
        <p className="m-0 flex items-center justify-center gap-2 text-sm text-muted">
          Friendly match <UnratedBadge />
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Link
          to={home}
          className="cut glow-rush inline-flex h-12 items-center justify-center bg-rush font-display font-bold tracking-widest text-ground uppercase no-underline"
        >
          Play again
        </Link>
        <Link
          to="/rankings?mode=rush"
          className="inline-flex h-12 items-center justify-center border border-line-strong font-display font-semibold tracking-widest text-ink uppercase no-underline hover:border-muted"
        >
          Rankings
        </Link>
      </div>

      {state.rounds.length > 0 ? (
        <section aria-label="Rounds" className="flex flex-col">
          <h2 className="m-0 mb-1 text-xs font-normal tracking-[0.14em] text-muted uppercase">
            Round by round
          </h2>
          <ol className="m-0 list-none p-0">
            {state.rounds.map((r) => (
              <li
                key={r.round}
                className="grid grid-cols-[2rem_1fr_auto_auto] items-center gap-3 border-b border-line/60 py-2 font-mono text-sm"
              >
                <span className="text-muted">{r.round}</span>
                <span className="truncate text-soft">
                  {languageLabel(r.language)} · {r.answer !== null ? r.options[r.answer] : "?"}
                </span>
                <span className={(r.yourPoints ?? 0) > 0 ? "text-you" : "text-muted"}>
                  {r.yourPoints ?? 0}
                </span>
                <span className={(r.rivalPoints ?? 0) > 0 ? "text-rival" : "text-muted"}>
                  {r.rivalPoints ?? 0}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </section>
  );
}

function LeaveButton({ onLeave }: { onLeave: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="h-10 cursor-pointer self-center border-0 bg-transparent px-4 font-display text-xs font-semibold tracking-widest text-muted uppercase hover:text-ink"
      >
        Leave match
      </button>
    );
  }
  return (
    <div role="group" aria-label="Leave the match?" className="flex flex-col gap-2">
      <p className="m-0 text-center text-sm text-soft">Leaving counts as a loss.</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="ghost" onClick={() => setConfirming(false)} disabled={leaving}>
          Stay
        </Button>
        <button
          type="button"
          disabled={leaving}
          onClick={() => {
            setLeaving(true);
            void onLeave();
          }}
          className="h-12 cursor-pointer border border-rival bg-rival/10 font-display font-semibold tracking-widest text-rival uppercase disabled:opacity-50"
        >
          Leave
        </button>
      </div>
    </div>
  );
}

function Playing({ view }: { view: RushView }) {
  const { state, phase, current, lastAnswer, answer } = view;
  if (!state) return null;
  const rival = state.players[1]!;
  const open = phase.kind === "open";

  return (
    <>
      {phase.kind === "open" ? (
        <TimerBar leftMs={phase.leftMs} totalMs={state.match.roundMs} />
      ) : phase.kind === "reveal" ? (
        <p className="m-0 h-5 text-center font-mono text-xs tracking-widest text-muted uppercase">
          {phase.round < state.match.rounds
            ? `Next round in ${seconds(phase.leftMs)}`
            : "Last round"}
        </p>
      ) : null}

      {current ? (
        <>
          <CodeCard round={current} />
          <p className="m-0 text-center font-display text-lg font-semibold tracking-wide">
            What does it print?
          </p>
          <div
            key={lastAnswer && lastAnswer.round === current.round ? lastAnswer.seq : 0}
            className={`grid gap-2.5 ${
              current.options.some((o) => o.length > 12 || o.includes("\n"))
                ? "grid-cols-1"
                : "grid-cols-2"
            } ${
              lastAnswer && lastAnswer.round === current.round
                ? lastAnswer.correct
                  ? "rush-pop"
                  : "rush-shake"
                : ""
            }`}
          >
            {current.options.map((text, index) => (
              <OptionButton
                key={index}
                text={text}
                index={index}
                round={current}
                open={open}
                onPick={answer}
              />
            ))}
          </div>
          <RoundStatus round={current} rival={rival} open={open} />
        </>
      ) : (
        <p role="status" className="m-0 py-10 text-center text-muted">
          {phase.kind === "ending" ? "Adding up the points…" : "Loading the round…"}
        </p>
      )}
    </>
  );
}

/** /rush/:id — an Output Rush match, built for a phone held in one hand. */
export function RushPage() {
  const { id = "" } = useParams();
  const view = useRush(id);
  const { state, error, phase } = view;

  if (error) {
    return (
      <main className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-12 text-center">
        <h1 className="m-0 font-display text-3xl font-bold uppercase italic">Match unavailable</h1>
        <p role="alert" className="m-0 text-soft">
          {error.code === "NOT_PARTICIPANT" ? "You're not a player in this match." : error.message}
        </p>
        <Link to="/arena?mode=rush" className="text-you">
          Back to the arena
        </Link>
      </main>
    );
  }
  if (!state || phase.kind === "loading") {
    return (
      <p role="status" className="p-10 text-center text-muted">
        Loading match…
      </p>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-3 px-3 pt-3 pb-24 md:pt-6">
      {phase.kind === "finished" ? (
        <Result state={state} />
      ) : (
        <>
          <ScoreBar state={state} phase={phase} />
          {phase.kind === "ready" ? (
            <GetReady state={state} leftMs={phase.leftMs} />
          ) : (
            <Playing view={view} />
          )}
          <div className="mt-auto pt-4">
            <LeaveButton onLeave={view.forfeit} />
          </div>
        </>
      )}
    </main>
  );
}
