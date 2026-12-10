import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../app";
import type { Db } from "../db";
import { ApiError } from "../errors";
interface SeriesRow {
  you: number;
  them: number;
  draws: number;
}

interface RematchRow {
  server_time: string;
  status: string;
  requested_by_you: boolean | null;
  cancel_reason: string | null;
  new_battle_id: string | null;
  window_ends_at: string;
  rated: boolean;
  series: SeriesRow;
}

const toRematch = (r: RematchRow) => ({
  serverTime: r.server_time,
  status: r.status,
  requestedByYou: r.requested_by_you ?? false,
  cancelReason: r.cancel_reason,
  newBattleId: r.new_battle_id,
  windowEndsAt: r.window_ends_at,
  rated: r.rated,
  series: r.series,
});

const uuidSchema = z.string().uuid();

function battleId(c: Context<AppContext>): string {
  const parsed = uuidSchema.safeParse(c.req.param("id"));
  if (!parsed.success) throw new ApiError("INVALID_INPUT");
  return parsed.data;
}

interface BattleStateRow {
  server_time: string;
  battle: {
    id: string;
    status: string;
    starts_at: string;
    ends_at: string;
    finished_at: string | null;
    winner_id: string | null;
    finish_reason: string | null;
    is_rated: boolean;
    mode: "standard" | "blitz";
    room_code: string | null;
    first_solved_at: string | null;
    overtime_ends_at: string | null;
    overtime_outcome: "solved" | "gave_up" | "timeout" | null;
    overtime_full_delta: number | null;
    rematch_of: string | null;
    series: SeriesRow;
  };
  players: {
    user_id: string;
    username: string;
    avatar: string;
    is_you: boolean;
    language: string | null;
    attempts: number;
    best_passed: number;
    rating_before: number;
    rating_after: number | null;
    result: string | null;
    solved_in_overtime: boolean;
  }[];
  total_tests: number;
  problem: {
    title: string;
    difficulty: string;
    statement_md: string;
    samples: { input: string; output: string; explanation?: string }[];
    time_limit_ms: number;
    memory_limit_kb: number;
  } | null;
}

export function registerBattleRoutes(app: Hono<AppContext>): void {
  // Full battle state for a participant. Used on load and after a reconnect,
  // so the client never depends on having received every live update.
  app.get("/api/battles/:id", async (c) => {
    const state = await c.get("db").rpc<BattleStateRow>("get_battle_state", {
      p_user: c.get("userId"),
      p_battle: battleId(c),
    });
    return c.json({
      serverTime: state.server_time,
      battle: {
        id: state.battle.id,
        status: state.battle.status,
        startsAt: state.battle.starts_at,
        endsAt: state.battle.ends_at,
        finishedAt: state.battle.finished_at,
        winnerId: state.battle.winner_id,
        finishReason: state.battle.finish_reason,
        isRated: state.battle.is_rated,
        mode: state.battle.mode,
        roomCode: state.battle.room_code,
        // Overtime: set once someone has solved it and the other player is
        // (or was) given extra time.
        firstSolvedAt: state.battle.first_solved_at,
        overtimeEndsAt: state.battle.overtime_ends_at,
        overtimeOutcome: state.battle.overtime_outcome,
        overtimeFullDelta: state.battle.overtime_full_delta,
        rematchOf: state.battle.rematch_of,
        series: state.battle.series,
      },
      players: state.players.map((p) => ({
        userId: p.user_id,
        username: p.username,
        avatar: p.avatar,
        isYou: p.is_you,
        language: p.language,
        attempts: p.attempts,
        bestPassed: p.best_passed,
        ratingBefore: p.rating_before,
        ratingAfter: p.rating_after,
        result: p.result,
        solvedInOvertime: p.solved_in_overtime,
      })),
      totalTests: state.total_tests,
      // null until the get-ready countdown is over.
      problem: state.problem && {
        title: state.problem.title,
        difficulty: state.problem.difficulty,
        statementMd: state.problem.statement_md,
        samples: state.problem.samples,
        timeLimitMs: state.problem.time_limit_ms,
        memoryLimitKb: state.problem.memory_limit_kb,
      },
    });
  });

  // ---- rematch: either player asks; it starts when both want it -------------
  const rematchCall = async (c: Context<AppContext>, fn: string, extra = {}) =>
    toRematch(
      await c.get("db").rpc<RematchRow>(fn, {
        p_user: c.get("userId"),
        p_battle: battleId(c),
        ...extra,
      }),
    );

  app.get("/api/battles/:id/rematch", async (c) => c.json(await rematchCall(c, "get_rematch")));
  app.post("/api/battles/:id/rematch", async (c) =>
    c.json(await rematchCall(c, "request_rematch")),
  );
  app.post("/api/battles/:id/rematch/respond", async (c) => {
    const body = z.object({ accept: z.boolean() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError("INVALID_INPUT");
    return c.json(await rematchCall(c, "respond_rematch", { p_accept: body.data.accept }));
  });
  app.post("/api/battles/:id/rematch/cancel", async (c) =>
    c.json(await rematchCall(c, "cancel_rematch")),
  );

  app.post("/api/battles/:id/forfeit", async (c) => {
    await c.get("db").rpc("forfeit_battle", { p_user: c.get("userId"), p_battle: battleId(c) });
    return c.json({ ok: true });
  });

  // Clients call this when their countdown reaches zero. The database decides
  // whether time is really up; before the deadline this does nothing.
  app.post("/api/battles/:id/finalize", async (c) => {
    const finished = await c.get("db").rpc<boolean>("request_finalize", {
      p_user: c.get("userId"),
      p_battle: battleId(c),
    });
    return c.json({ finished });
  });
}

/**
 * Safety net run every minute by a Cron Trigger: resolves battles whose time
 * is up even if both players have left, and clears stuck rows.
 */
export async function runScheduledSweep(db: Db): Promise<{ finalized: number }> {
  const finalized = await db.rpc<number>("finalize_expired_battles");
  const rush = await db.rpc<number>("finalize_expired_rush");
  await db.rpc("sweep_stale");
  return { finalized: finalized + rush };
}
