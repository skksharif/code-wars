import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, createUser, one, resetState } from "../../../supabase/tests/helpers.ts";
import { createApp } from "../src/app";
import type { Env } from "../src/env";
import { runScheduledSweep } from "../src/routes/battles";
import { createPgliteDb } from "./pglite-db";

const env: Env = { SUPABASE_URL: "http://unused.test", SUPABASE_SERVICE_ROLE_KEY: "unused" };

let pg: PGlite;
let app: ReturnType<typeof createApp>;
let alice: string;
let bob: string;

beforeAll(async () => {
  pg = await createDb();
  app = createApp({
    verifyToken: async (token) => (/^[0-9a-f-]{36}$/.test(token) ? token : null),
    createDb: () => createPgliteDb(pg),
  });
});
afterAll(() => pg.close());
beforeEach(async () => {
  await resetState(pg);
  alice = await createUser(pg, "alice");
  bob = await createUser(pg, "bob");
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(user: string, method: string, path: string, body?: unknown) {
  const res = await app.request(
    path,
    {
      method,
      headers: { Authorization: `Bearer ${user}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
  return { status: res.status, body: (await res.json()) as Json };
}

async function matchUp(): Promise<string> {
  expect((await call(alice, "POST", "/api/rush/join")).body.status).toBe("queued");
  const matched = await call(bob, "POST", "/api/rush/join");
  expect(matched.body.status).toBe("matched");
  return matched.body.matchId as string;
}

async function openRound(match: string, round: number) {
  await pg.query(
    `update public.rush_matches
     set starts_at = now() - (($2::int - 1) * 15000 + 1000) * interval '1 millisecond',
         ends_at = now() - (($2::int - 1) * 15000 + 1000) * interval '1 millisecond'
           + rounds * 15000 * interval '1 millisecond'
     where id = $1`,
    [match, round],
  );
}

describe("Output Rush API", () => {
  it("matches, shows the round, takes an answer and hides the rival's", async () => {
    const match = await matchUp();
    expect((await call(alice, "GET", "/api/rush/active")).body.matchId).toBe(match);

    const ready = await call(alice, "GET", `/api/rush/${match}`);
    expect(ready.body.match).toMatchObject({ status: "active", isRated: true, rounds: 10 });
    expect(ready.body.rounds).toEqual([]);

    await openRound(match, 1);
    const open = await call(alice, "GET", `/api/rush/${match}`);
    expect(open.body.rounds[0]).toMatchObject({ round: 1, revealed: false, answer: null });
    expect(open.body.rounds[0].options).toHaveLength(4);
    // The answer index is never sent before the player answers.
    expect(JSON.stringify(open.body)).not.toContain('"answer":0');

    const answered = await call(alice, "POST", `/api/rush/${match}/answer`, {
      round: 1,
      choice: 2,
    });
    expect(answered.status).toBe(200);
    expect(answered.body).toMatchObject({ round: 1, choice: 2 });
    expect(typeof answered.body.correct).toBe("boolean");

    const again = await call(alice, "POST", `/api/rush/${match}/answer`, { round: 1, choice: 1 });
    expect(again).toMatchObject({ status: 409, body: { error: { code: "ALREADY_ANSWERED" } } });

    const late = await call(bob, "POST", `/api/rush/${match}/answer`, { round: 2, choice: 1 });
    expect(late).toMatchObject({ status: 409, body: { error: { code: "ROUND_CLOSED" } } });

    const rival = await call(bob, "GET", `/api/rush/${match}`);
    expect(rival.body.rounds[0]).toMatchObject({ rivalAnswered: true, rivalChoice: null });
  });

  it("validates input", async () => {
    const match = await matchUp();
    expect((await call(alice, "GET", "/api/rush/nonsense")).status).toBe(400);
    const bad = await call(alice, "POST", `/api/rush/${match}/answer`, { round: 1, choice: 9 });
    expect(bad.status).toBe(400);
  });

  it("forfeits, and the sweep ends matches whose time is up", async () => {
    const match = await matchUp();
    expect((await call(bob, "POST", `/api/rush/${match}/forfeit`)).body).toEqual({ ok: true });
    const done = await call(alice, "GET", `/api/rush/${match}`);
    expect(done.body.match).toMatchObject({ status: "finished", winnerId: alice });
    expect(done.body.players[0]).toMatchObject({ isYou: true, result: "win", ratingAfter: 1216 });
    expect((await call(alice, "GET", "/api/rush/active")).body.matchId).toBeNull();

    const next = await matchUp();
    await pg.query(
      "update public.rush_matches set starts_at = now() - interval '300 seconds', ends_at = now() - interval '1 second' where id = $1",
      [next],
    );
    expect((await runScheduledSweep(createPgliteDb(pg))).finalized).toBe(1);
    const row = await one<{ status: string }>(
      pg,
      "select status from public.rush_matches where id = $1",
      [next],
    );
    expect(row.status).toBe("finished");
  });

  it("runs a Rush room from create to start", async () => {
    const created = await call(alice, "POST", "/api/rooms", {
      game: "rush",
      difficulty: "easy",
      rounds: 15,
    });
    expect(created.body).toMatchObject({ game: "rush", rounds: 15, difficulty: "easy" });
    await call(bob, "POST", "/api/rooms/join", { code: created.body.code });
    const started = await call(alice, "POST", `/api/rooms/${created.body.id}/start`);
    expect(started.body).toMatchObject({ status: "started", battleId: null });
    const state = await call(bob, "GET", `/api/rush/${started.body.rushMatchId}`);
    expect(state.body.match).toMatchObject({ isRated: false, rounds: 15 });

    expect(
      (await call(alice, "POST", "/api/rooms", { game: "rush", difficulty: "easy", rounds: 7 }))
        .status,
    ).toBe(400);
    const recent = await call(alice, "GET", "/api/rooms/recent");
    expect(recent.body.rooms[0]).toMatchObject({ game: "rush", rounds: 15 });
  });

  it("still creates coding rooms as before", async () => {
    const created = await call(alice, "POST", "/api/rooms", { difficulty: "any", minutes: 10 });
    expect(created.body).toMatchObject({ game: "code", minutes: 10, rounds: null });
  });
});
