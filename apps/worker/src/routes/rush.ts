import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../app";
import { ApiError } from "../errors";

interface FindRushResult {
  status: "queued" | "matched" | "timeout";
  match_id?: string;
  waited_ms?: number;
}

interface RushStateRow {
  server_time: string;
  match: {
    id: string;
    status: "active" | "finished";
    is_rated: boolean;
    rounds: number;
    round_ms: number;
    reveal_ms: number;
    starts_at: string;
    ends_at: string;
    finished_at: string | null;
    winner_id: string | null;
    finish_reason: "score" | "draw" | "forfeit" | null;
    room_code: string | null;
  };
  players: {
    user_id: string;
    username: string;
    avatar: string;
    is_you: boolean;
    rating_before: number;
    rating_after: number | null;
    result: "win" | "loss" | "draw" | null;
    correct: number | null;
    score: number;
  }[];
  rounds: {
    round: number;
    opens_at: string;
    closes_at: string;
    language: string;
    difficulty: string;
    code: string;
    options: string[];
    revealed: boolean;
    answer: number | null;
    your_choice: number | null;
    your_points: number | null;
    rival_answered: boolean;
    rival_choice: number | null;
    rival_points: number | null;
  }[];
}

interface AnswerRow {
  round: number;
  choice: number;
  correct: boolean;
  points: number;
  answer: number;
}

function matchId(c: Context<AppContext>): string {
  const parsed = z.string().uuid().safeParse(c.req.param("id"));
  if (!parsed.success) throw new ApiError("INVALID_INPUT");
  return parsed.data;
}

const answerSchema = z
  .object({ round: z.number().int().min(1).max(15), choice: z.number().int().min(0).max(3) })
  .strict();

/** Output Rush: quick match, match state, answers and forfeit. */
export function registerRushRoutes(app: Hono<AppContext>): void {
  // Join the Rush queue or refresh the heartbeat (every 5 seconds while searching).
  app.post("/api/rush/join", async (c) => {
    const result = await c
      .get("db")
      .rpc<FindRushResult>("find_rush_match", { p_user: c.get("userId") });
    if (result.status === "matched") return c.json({ status: "matched", matchId: result.match_id });
    if (result.status === "timeout") return c.json({ status: "timeout" });
    return c.json({ status: "queued", waitedMs: result.waited_ms ?? 0 });
  });

  app.post("/api/rush/cancel", async (c) => {
    await c.get("db").rpc("cancel_matchmaking", { p_user: c.get("userId") });
    return c.json({ ok: true });
  });

  // Lets the client resume a match after a reload.
  app.get("/api/rush/active", async (c) => {
    const rows = await c
      .get("db")
      .select<{ match_id: string }>(
        "rush_players",
        `user_id=eq.${encodeURIComponent(c.get("userId"))}&is_active=eq.true&select=match_id`,
      );
    return c.json({ matchId: rows[0]?.match_id ?? null });
  });

  app.get("/api/rush/:id", async (c) => {
    const s = await c.get("db").rpc<RushStateRow>("get_rush_state", {
      p_user: c.get("userId"),
      p_match: matchId(c),
    });
    return c.json({
      serverTime: s.server_time,
      match: {
        id: s.match.id,
        status: s.match.status,
        isRated: s.match.is_rated,
        rounds: s.match.rounds,
        roundMs: s.match.round_ms,
        revealMs: s.match.reveal_ms,
        startsAt: s.match.starts_at,
        endsAt: s.match.ends_at,
        finishedAt: s.match.finished_at,
        winnerId: s.match.winner_id,
        finishReason: s.match.finish_reason,
        roomCode: s.match.room_code,
      },
      players: s.players.map((p) => ({
        userId: p.user_id,
        username: p.username,
        avatar: p.avatar,
        isYou: p.is_you,
        ratingBefore: p.rating_before,
        ratingAfter: p.rating_after,
        result: p.result,
        correct: p.correct,
        score: p.score,
      })),
      rounds: s.rounds.map((r) => ({
        round: r.round,
        opensAt: r.opens_at,
        closesAt: r.closes_at,
        language: r.language,
        difficulty: r.difficulty,
        code: r.code,
        options: r.options,
        revealed: r.revealed,
        answer: r.answer,
        yourChoice: r.your_choice,
        yourPoints: r.your_points,
        rivalAnswered: r.rival_answered,
        rivalChoice: r.rival_choice,
        rivalPoints: r.rival_points,
      })),
    });
  });

  app.post("/api/rush/:id/answer", async (c) => {
    const id = matchId(c);
    const body = answerSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError("INVALID_INPUT");
    const result = await c.get("db").rpc<AnswerRow>("answer_rush", {
      p_user: c.get("userId"),
      p_match: id,
      p_round: body.data.round,
      p_choice: body.data.choice,
    });
    return c.json(result);
  });

  app.post("/api/rush/:id/forfeit", async (c) => {
    await c.get("db").rpc("forfeit_rush", { p_user: c.get("userId"), p_match: matchId(c) });
    return c.json({ ok: true });
  });
}
