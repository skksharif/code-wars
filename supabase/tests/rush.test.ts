import type { PGlite } from "@electric-sql/pglite";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RUSH_QUESTIONS, rushOptions } from "../seed/rush-questions.ts";
import {
  all,
  asClient,
  createDb,
  createUser,
  expectDbError,
  findMatch,
  makeBattle,
  one,
  resetState,
} from "./helpers.ts";

let db: PGlite;
beforeAll(async () => {
  db = await createDb();
});
afterAll(() => db.close());

let a: string;
let b: string;
beforeEach(async () => {
  await resetState(db);
  a = await createUser(db, "rush_alpha");
  b = await createUser(db, "rush_bravo");
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const rpc = async (sql: string, params: unknown[]) => (await one<{ r: Json }>(db, sql, params)).r;
const findRush = (user: string) => rpc("select public.find_rush_match($1) as r", [user]);
const state = (user: string, match: string) =>
  rpc("select public.get_rush_state($1, $2) as r", [user, match]);
const answer = (user: string, match: string, round: number, choice: number) =>
  rpc("select public.answer_rush($1, $2, $3, $4) as r", [user, match, round, choice]);

async function quickMatch(): Promise<string> {
  await findRush(a);
  const matched = await findRush(b);
  expect(matched.status).toBe("matched");
  return matched.match_id as string;
}

/** Moves the match clock so `round` opened `intoMs` ago. */
async function openRound(match: string, round: number, intoMs = 1000) {
  await db.query(
    `update public.rush_matches
     set starts_at = now() - (($2::int - 1) * 15000 + $3::int) * interval '1 millisecond',
         ends_at = now() - (($2::int - 1) * 15000 + $3::int) * interval '1 millisecond'
           + rounds * 15000 * interval '1 millisecond'
     where id = $1`,
    [match, round, intoMs],
  );
}

async function rightChoice(match: string, round: number): Promise<number> {
  const row = await one<{ answer: number }>(
    db,
    `select q.answer from public.rush_match_rounds r
     join public.rush_questions q on q.id = r.question_id
     where r.match_id = $1 and r.round_no = $2`,
    [match, round],
  );
  return row.answer;
}

const profile = (user: string) =>
  one<{ rating: number; rush_rating: number; rush_wins: number; rush_losses: number }>(
    db,
    "select rating, rush_rating, rush_wins, rush_losses from public.profiles where id = $1",
    [user],
  );

describe("Output Rush questions", () => {
  it("are all loaded, with four different options and the answer among them", async () => {
    const rows = await all<{ slug: string; options: string[]; answer: number }>(
      db,
      "select slug, options, answer from public.rush_questions",
    );
    expect(rows).toHaveLength(RUSH_QUESTIONS.length);
    for (const q of RUSH_QUESTIONS) {
      const { options, answer } = rushOptions(q);
      expect(new Set(options).size, q.slug).toBe(4);
      expect(options[answer], q.slug).toBe(q.answer);
    }
    expect(new Set(RUSH_QUESTIONS.map((q) => q.slug)).size).toBe(RUSH_QUESTIONS.length);
  });

  it("have the right answer for every JavaScript snippet (run in Node)", () => {
    for (const q of RUSH_QUESTIONS.filter((x) => x.language === "javascript")) {
      const run = spawnSync(process.execPath, ["-e", q.code], { encoding: "utf8" });
      const printed = run.status === 0 ? run.stdout.replace(/\r/g, "").trimEnd() : "Error";
      expect(printed, q.slug).toBe(q.answer);
    }
  });
});

describe("Output Rush quick match", () => {
  it("pairs two queued players into a rated 10-round match", async () => {
    expect((await findRush(a)).status).toBe("queued");
    const match = await quickMatch();
    const m = await one<Json>(db, "select * from public.rush_matches where id = $1", [match]);
    expect(m).toMatchObject({ is_rated: true, rounds: 10, status: "active" });
    const rounds = await all(db, "select * from public.rush_match_rounds where match_id = $1", [
      match,
    ]);
    expect(rounds).toHaveLength(10);
    // A second heartbeat from either player returns the same match.
    expect((await findRush(a)).match_id).toBe(match);
  });

  it("never pairs Rush with the coding queues", async () => {
    await findMatch(db, a);
    expect((await findRush(b)).status).toBe("queued");
  });

  it("hides questions until their round opens, and the rival's answer until the reveal", async () => {
    const match = await quickMatch();
    // Get-ready: nothing to see yet.
    expect((await state(a, match)).rounds).toEqual([]);
    await expectDbError(answer(a, match, 1, 0), "BATTLE_NOT_STARTED");

    await openRound(match, 1, 2000);
    const right = await rightChoice(match, 1);
    const before = await state(a, match);
    expect(before.rounds).toHaveLength(1);
    expect(before.rounds[0]).toMatchObject({ round: 1, revealed: false, answer: null });
    expect(before.rounds[0].options).toHaveLength(4);

    const mine = await answer(a, match, 1, right);
    expect(mine).toMatchObject({ correct: true, answer: right });
    // About 2 s into 12: 100 + ~83 for speed.
    expect(mine.points).toBeGreaterThan(175);
    expect(mine.points).toBeLessThanOrEqual(184);
    await expectDbError(answer(a, match, 1, right), "ALREADY_ANSWERED");

    const rivalView = await state(b, match);
    expect(rivalView.rounds[0]).toMatchObject({
      rival_answered: true,
      rival_choice: null,
      rival_points: null,
      answer: null,
    });
    // The rival's score does not include an unrevealed round.
    expect(rivalView.players.find((p: Json) => !p.is_you).score).toBe(0);
    expect((await state(a, match)).players.find((p: Json) => p.is_you).score).toBe(mine.points);

    // Round 1 closes: everything is shown.
    await openRound(match, 2, 500);
    const after = await state(b, match);
    expect(after.rounds).toHaveLength(2);
    expect(after.rounds[0]).toMatchObject({
      revealed: true,
      answer: right,
      rival_choice: right,
      rival_points: mine.points,
    });
    expect(after.players.find((p: Json) => !p.is_you).score).toBe(mine.points);
  });

  it("refuses answers outside the open round and invalid choices", async () => {
    const match = await quickMatch();
    await openRound(match, 2, 500);
    await expectDbError(answer(a, match, 1, 0), "ROUND_CLOSED");
    await expectDbError(answer(a, match, 3, 0), "ROUND_CLOSED");
    await expectDbError(answer(a, match, 11, 0), "ROUND_CLOSED");
    await expectDbError(answer(a, match, 2, 4), "INVALID_INPUT");
    const stranger = await createUser(db, "stranger");
    await expectDbError(answer(stranger, match, 2, 0), "NOT_PARTICIPANT");
    // In the reveal gap after round 2 closes, round 2 can no longer be answered.
    await openRound(match, 2, 12_500);
    await expectDbError(answer(a, match, 2, 0), "ROUND_CLOSED");
  });

  it("scores wrong answers 0 and ends at once when both answer the last round", async () => {
    const match = await quickMatch();
    for (let round = 1; round <= 10; round++) {
      await openRound(match, round, 1000);
      const right = await rightChoice(match, round);
      await answer(a, match, round, right);
      await answer(b, match, round, (right + 1) % 4);
    }
    const m = await one<Json>(db, "select * from public.rush_matches where id = $1", [match]);
    expect(m).toMatchObject({ status: "finished", winner_id: a, finish_reason: "score" });

    const players = await all<Json>(
      db,
      "select user_id, score, correct, result, rating_before, rating_after, is_active from public.rush_players where match_id = $1",
      [match],
    );
    const pa = players.find((p) => p.user_id === a)!;
    const pb = players.find((p) => p.user_id === b)!;
    expect(pa).toMatchObject({ correct: 10, result: "win", is_active: false });
    expect(pa.score).toBeGreaterThan(1800);
    expect(pb).toMatchObject({ score: 0, correct: 0, result: "loss" });
    expect(pa.rating_after - pa.rating_before).toBe(16);

    // Only the Rush rating moved.
    expect(await profile(a)).toEqual({
      rating: 1200,
      rush_rating: 1216,
      rush_wins: 1,
      rush_losses: 0,
    });
    expect(await profile(b)).toEqual({
      rating: 1200,
      rush_rating: 1184,
      rush_wins: 0,
      rush_losses: 1,
    });

    const final = await state(b, match);
    expect(final.match.status).toBe("finished");
    expect(final.rounds).toHaveLength(10);
    expect(final.players[0]).toMatchObject({ is_you: true, correct: 0, score: 0 });
  });

  it("is a draw on equal points and finishes by the clock", async () => {
    const match = await quickMatch();
    await db.query(
      `update public.rush_matches set starts_at = now() - interval '200 seconds',
         ends_at = now() - interval '1 second' where id = $1`,
      [match],
    );
    expect((await one<{ n: number }>(db, "select public.finalize_expired_rush() as n")).n).toBe(1);
    const m = await one<Json>(db, "select * from public.rush_matches where id = $1", [match]);
    expect(m).toMatchObject({ status: "finished", winner_id: null, finish_reason: "draw" });
    expect((await profile(a)).rush_rating).toBe(1200);
  });

  it("forfeit is a loss and shows only the rounds reached", async () => {
    const match = await quickMatch();
    await openRound(match, 3, 1000);
    await db.query("select public.forfeit_rush($1, $2)", [b, match]);
    const m = await one<Json>(db, "select * from public.rush_matches where id = $1", [match]);
    expect(m).toMatchObject({ status: "finished", winner_id: a, finish_reason: "forfeit" });
    expect((await state(a, match)).rounds).toHaveLength(3);
    // Forfeiting again changes nothing.
    await db.query("select public.forfeit_rush($1, $2)", [b, match]);
    expect((await profile(a)).rush_rating).toBe(1216);
  });
});

describe("one game at a time", () => {
  it("keeps a player in a Rush match out of coding battles, rooms and queues", async () => {
    const match = await quickMatch();
    const c = await createUser(db, "rush_charlie");
    await findMatch(db, c);
    await expectDbError(findMatch(db, a), "ALREADY_IN_BATTLE");
    await expectDbError(
      one(db, "select public.create_room($1, 'any', 15)", [a]),
      "ALREADY_IN_BATTLE",
    );
    expect(await one<{ r: boolean }>(db, "select public.in_active_battle($1) as r", [a])).toEqual({
      r: true,
    });
    await db.query("select public.forfeit_rush($1, $2)", [a, match]);
    expect((await findMatch(db, a)).status).toBe("matched");
  });

  it("keeps a player in a coding battle out of Rush", async () => {
    await makeBattle(db, a, b);
    await expectDbError(findRush(a), "ALREADY_IN_BATTLE");
  });
});

describe("Output Rush rooms", () => {
  it("creates, joins and starts an unrated match with the chosen rounds", async () => {
    const room = await rpc("select public.create_rush_room($1, 'hard', 5) as r", [a]);
    expect(room).toMatchObject({ game: "rush", rounds: 5, difficulty: "hard", status: "open" });
    await rpc("select public.join_room($1, $2) as r", [b, room.code]);
    const started = await rpc("select public.start_room($1, $2) as r", [a, room.id]);
    expect(started).toMatchObject({ status: "started", battle_id: null });
    const match = started.rush_match_id as string;

    const m = await one<Json>(db, "select * from public.rush_matches where id = $1", [match]);
    expect(m).toMatchObject({ is_rated: false, rounds: 5 });
    const hard = await one<{ n: number }>(
      db,
      `select count(*)::int as n from public.rush_match_rounds r
       join public.rush_questions q on q.id = r.question_id
       where r.match_id = $1 and q.difficulty = 'hard'`,
      [match],
    );
    expect(hard.n).toBe(5);
    expect((await state(b, match)).match.room_code).toBe(room.code);

    await db.query("select public.forfeit_rush($1, $2)", [b, match]);
    expect((await profile(a)).rush_rating).toBe(1200);
    expect((await profile(a)).rush_wins).toBe(0);

    const recent = await rpc("select public.get_recent_rooms($1) as r", [a]);
    expect(recent[0]).toMatchObject({ game: "rush", rounds: 5 });
  });

  it("refuses rounds other than 5, 10 or 15", async () => {
    await expectDbError(
      one(db, "select public.create_rush_room($1, 'any', 7)", [a]),
      "INVALID_INPUT",
    );
  });
});

describe("Output Rush security", () => {
  it("never lets a client read questions, rounds or answers", async () => {
    const match = await quickMatch();
    await openRound(match, 1);
    await answer(a, match, 1, 0);
    for (const table of ["rush_questions", "rush_match_rounds", "rush_answers"]) {
      await expectDbError(
        asClient(db, a, () => db.query(`select * from public.${table}`)),
        /permission denied/,
      );
    }
  });

  it("lets players read only their own matches and players", async () => {
    const match = await quickMatch();
    const c = await createUser(db, "rush_charlie");
    const mine = await asClient(db, a, () =>
      db.query("select id from public.rush_matches where id = $1", [match]),
    );
    expect(mine.rows).toHaveLength(1);
    const theirs = await asClient(db, c, () =>
      db.query("select * from public.rush_players where match_id = $1", [match]),
    );
    expect(theirs.rows).toHaveLength(0);
  });

  it("does not let clients call the Rush functions", async () => {
    const match = await quickMatch();
    await expectDbError(
      asClient(db, a, () => db.query("select public.answer_rush($1, $2, 1, 0)", [a, match])),
      /permission denied/,
    );
    await expectDbError(
      asClient(db, a, () => db.query("select public.find_rush_match($1)", [a])),
      /permission denied/,
    );
  });

  it("publishes the Rush leaderboard", async () => {
    const rows = await asClient(db, null, () =>
      db.query<Json>("select username, rating from public.rush_leaderboard order by username"),
    );
    expect(rows.rows.map((r) => r.username)).toEqual(["rush_alpha", "rush_bravo"]);
  });
});
