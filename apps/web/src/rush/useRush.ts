import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type RushAnswer, type RushRound, type RushState } from "../lib/api";
import { useServices } from "../services";

/**
 * Where the match is on its clock. Rounds run on a fixed schedule from the
 * server's `startsAt`: `roundMs` to answer, then `revealMs` of reveal.
 */
export type RushPhase =
  | { kind: "loading" }
  | { kind: "ready"; leftMs: number }
  | { kind: "open"; round: number; leftMs: number }
  | { kind: "reveal"; round: number; leftMs: number }
  /** The clock has run out; waiting for the server to add up the points. */
  | { kind: "ending" }
  | { kind: "finished" };

export function rushPhase(state: RushState | null, serverNow: number): RushPhase {
  if (!state) return { kind: "loading" };
  const m = state.match;
  if (m.status === "finished") return { kind: "finished" };
  const start = Date.parse(m.startsAt);
  if (serverNow < start) return { kind: "ready", leftMs: start - serverNow };
  const slot = m.roundMs + m.revealMs;
  const round = Math.floor((serverNow - start) / slot) + 1;
  if (round > m.rounds) return { kind: "ending" };
  const into = serverNow - start - (round - 1) * slot;
  if (into < m.roundMs) return { kind: "open", round, leftMs: m.roundMs - into };
  return { kind: "reveal", round, leftMs: slot - into };
}

/**
 * A fetch that started before an answer was accepted can arrive after it.
 * Keep answers this page already knows about instead of showing them as
 * unanswered (and keep their points in your score) until the server has them.
 */
export function keepAnswers(next: RushState, previous: RushState | null): RushState {
  if (!previous || previous.match.id !== next.match.id) return next;
  let kept = false;
  let extra = 0;
  const rounds = next.rounds.map((r) => {
    const known = previous.rounds.find((p) => p.round === r.round);
    if (!known || known.yourPoints === null || r.yourChoice !== null) return r;
    kept = true;
    extra += known.yourPoints;
    return {
      ...r,
      yourChoice: known.yourChoice,
      yourPoints: known.yourPoints,
      answer: r.answer ?? known.answer,
    };
  });
  if (!kept) return next;
  return {
    ...next,
    rounds,
    players: next.players.map((p) =>
      p.isYou && next.match.status === "active" ? { ...p, score: p.score + extra } : p,
    ),
  };
}

const phaseKey = (p: RushPhase) => ("round" in p ? `${p.kind}-${p.round}` : p.kind);

export interface RushView {
  state: RushState | null;
  error: ApiError | null;
  phase: RushPhase;
  /** The round being played or revealed, once its question has arrived. */
  current: RushRound | null;
  /** Feedback for your latest answer (shake or pop); changes each time. */
  lastAnswer: (RushAnswer & { seq: number }) | null;
  answering: boolean;
  answer: (choice: number) => void;
  forfeit: () => Promise<void>;
}

export function useRush(matchId: string): RushView {
  const { api, live, timing } = useServices();
  const [state, setState] = useState<RushState | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [answering, setAnswering] = useState(false);
  const [lastAnswer, setLastAnswer] = useState<RushView["lastAnswer"]>(null);
  const stateRef = useRef<RushState | null>(null);
  const lastRetryRef = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const next = keepAnswers(await api.getRush(matchId), stateRef.current);
      stateRef.current = next;
      setState(next);
      setOffset(Date.parse(next.serverTime) - Date.now());
      setError(null);
    } catch (caught) {
      // Keep showing what we have through a temporary failure.
      if (!stateRef.current) {
        setError(
          caught instanceof ApiError
            ? caught
            : new ApiError("INTERNAL", "Something went wrong.", 500),
        );
      }
    }
  }, [api, matchId]);

  useEffect(() => {
    void refresh();
    const stop = live.watchRush(matchId, () => void refresh());
    const poll = setInterval(() => void refresh(), timing.pollMs);
    const tick = setInterval(() => setNow(Date.now()), timing.tickMs);
    return () => {
      stop();
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [matchId, live, refresh, timing.pollMs, timing.tickMs]);

  const phase = rushPhase(state, now + offset);
  const key = phaseKey(phase);
  const roundNo = "round" in phase ? phase.round : null;
  const current = roundNo ? (state?.rounds.find((r) => r.round === roundNo) ?? null) : null;

  // A new round opened or one closed: fetch its question or its reveal.
  useEffect(() => {
    if (key === "loading" || key === "finished") return;
    const fetchSoon = setTimeout(() => void refresh(), 150);
    return () => clearTimeout(fetchSoon);
  }, [key, refresh]);

  // The question (or reveal) is not in yet, or the clock is out but the match
  // is not finished: ask again, at most every retryMs.
  const missing =
    phase.kind === "ending" ||
    ((phase.kind === "open" || phase.kind === "reveal") &&
      (!current || (phase.kind === "reveal" && !current.revealed)));
  useEffect(() => {
    if (!missing) return;
    const since = Date.now() - lastRetryRef.current;
    const wait = Math.max(0, timing.retryMs - since);
    const retry = setTimeout(() => {
      lastRetryRef.current = Date.now();
      void refresh();
    }, wait);
    return () => clearTimeout(retry);
  }, [missing, now, refresh, timing.retryMs]);

  const answer = useCallback(
    (choice: number) => {
      const s = stateRef.current;
      if (!s || roundNo === null || phase.kind !== "open" || answering) return;
      const round = s.rounds.find((r) => r.round === roundNo);
      if (!round || round.yourChoice !== null) return;
      setAnswering(true);
      // Show the pick at once; the server's verdict follows.
      const mark = (patch: Partial<RushRound>, points = 0) => {
        const base = stateRef.current;
        if (!base) return;
        // A refresh may already have brought these points in the score.
        const counted = base.rounds.find((r) => r.round === roundNo)?.yourPoints != null;
        const add = counted ? 0 : points;
        const next: RushState = {
          ...base,
          rounds: base.rounds.map((r) => (r.round === roundNo ? { ...r, ...patch } : r)),
          players: base.players.map((p) => (p.isYou ? { ...p, score: p.score + add } : p)),
        };
        stateRef.current = next;
        setState(next);
      };
      mark({ yourChoice: choice });
      api.answerRush(s.match.id, roundNo, choice).then(
        (result) => {
          mark(
            { yourChoice: choice, yourPoints: result.points, answer: result.answer },
            result.points,
          );
          setLastAnswer((prev) => ({ ...result, seq: (prev?.seq ?? 0) + 1 }));
          if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
            navigator.vibrate(result.correct ? 35 : [60, 50, 60]);
          }
          setAnswering(false);
        },
        () => {
          // Too late, or already answered elsewhere: take the server's view.
          mark({ yourChoice: null });
          setAnswering(false);
          void refresh();
        },
      );
    },
    [api, answering, phase.kind, refresh, roundNo],
  );

  const forfeit = useCallback(async () => {
    try {
      await api.forfeitRush(matchId);
    } finally {
      await refresh();
    }
  }, [api, matchId, refresh]);

  return { state, error, phase, current, lastAnswer, answering, answer, forfeit };
}
