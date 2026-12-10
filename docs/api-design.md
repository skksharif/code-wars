# API Design

Status: **Gate 2 approved 2026-11-14.**
Last updated: 2026-11-14

## 1. Worker API

Base path `/api`. Every route except `/api/health` requires `Authorization: Bearer <Supabase access token>`. The user id always comes from the token. Bodies are JSON and validated with zod.

| Method | Path | Body | Success response | Notes |
|---|---|---|---|---|
| GET | `/health` | — | `{ ok: true }` | |
| POST | `/matchmaking/join` | — | `{ status: "queued", waitedMs }`, `{ status: "matched", battleId }` or `{ status: "timeout" }` (60 s without a match; the user is removed from the queue) | Also the heartbeat; call every 5 s while searching |
| POST | `/matchmaking/cancel` | — | `{ ok: true }` | |
| GET | `/battles/active` | — | `{ battleId \| null }` | Used on page load to resume |
| GET | `/battles/:id` | — | `serverTime`, `battle`, `players` (you first, with progress and rating fields), `totalTests`, and `problem` with samples (null until `starts_at`). Own submissions are read directly from Supabase | Participants only |
| POST | `/battles/:id/run` | `{ language, code }` | `{ verdict, passed, total, compileOutput?, cases: [{ input, expected, actual, status }] }` | Sample tests only; 5 s cooldown |
| POST | `/battles/:id/submit` | `{ language, code }` | `{ submissionId, verdict, passed, total, compileOutput?, battleFinished }` | Hidden tests; 10 s cooldown; no test content returned |
| POST | `/profile/avatar` | `{ avatar }` (cipher, kernel, vector, nova, pixel or echo) | `{ avatar }` | Changes only the signed-in player's avatar |
| POST | `/battles/:id/forfeit` | — | `{ ok: true }` | |
| POST | `/battles/:id/finalize` | — | `{ finished: boolean }` | Idempotent; no effect before `ends_at` |
| POST | `/rooms` | `{ difficulty: any\|easy\|medium\|hard, minutes: 10\|15\|30 }` | Room | Custom match. Closes the player's other open room |
| GET | `/rooms/current` | — | `{ room \| null }` | The open room the player hosts or has joined |
| GET | `/rooms/code/:code` | — | Room | Look up before joining. `ROOM_NOT_FOUND`, `ROOM_EXPIRED` (410), `ROOM_FULL` |
| POST | `/rooms/join` | `{ code }` | Room | `ROOM_OWN`, `ROOM_FULL`, `ROOM_EXPIRED`, `ALREADY_IN_BATTLE` |
| GET | `/rooms/:id` | — | Room | Host and guest only |
| POST | `/rooms/:id/leave` | — | `{ ok: true }` | Host closes the room; guest leaves it |
| POST | `/rooms/:id/start` | — | Room with `battleId` | Host only (`NOT_HOST`), needs a guest (`ROOM_NOT_READY`); creates an unrated battle |
| POST | `/battles/:id/rematch` | — | Room | Finished custom battles only; same settings, friend put in if free |

| GET | `/friends` | — | `{ friends: [{ userId, username, avatar, rating, friendsSince, inBattle, headToHead: { wins, losses, draws } }], incoming, outgoing }` | |
| GET | `/friends/status/:username` | — | `{ userId, status: none\|outgoing\|incoming\|friends\|self, inBattle, headToHead }` | For the profile button |
| POST | `/friends/request` | `{ username }` | `{ status, userId }` | `PLAYER_NOT_FOUND`, `FRIEND_SELF`, `ALREADY_FRIENDS`, `REQUEST_DECLINED` (24 h), `FRIEND_LIMIT`, `TOO_MANY_REQUESTS`. Asking someone who asked you accepts |
| POST | `/friends/respond` | `{ userId, accept }` | `{ status, userId }` | `REQUEST_NOT_FOUND` |
| POST | `/friends/remove` | `{ userId }` | `{ status: "none", userId }` | Unfriend or withdraw a request; ends pending challenges between the two |
| POST | `/challenges` | `{ userId, difficulty, minutes }` | Challenge | Friends only (`NOT_FRIENDS`); `FRIEND_BUSY`, `ALREADY_IN_BATTLE`. Replaces your previous unanswered challenge; a crossed challenge starts the battle |
| POST | `/challenges/:id/respond` | `{ accept }` | Challenge (with `battleId` when accepted) | `CHALLENGE_EXPIRED` (410), `CHALLENGE_GONE`; returns `status: cancelled, cancelReason: challenger_busy` if the challenger got busy |
| POST | `/challenges/:id/cancel` | — | Challenge | Challenger only |
| GET | `/notifications` | — | `{ friendRequests, incomingChallenges, outgoingChallenge, serverTime }` | Bell and pop-ups |

| GET | `/battles/:id/rematch` | — | Rematch | Battle players only |
| POST | `/battles/:id/rematch` | — | Rematch | Ask; if the other player already asked, the rematch starts. `REMATCH_EXPIRED` (410, 60 s after the end), `REMATCH_DECLINED`, `OPPONENT_BUSY`, `ALREADY_IN_BATTLE` |
| POST | `/battles/:id/rematch/respond` | `{ accept }` | Rematch (with `newBattleId` when accepted) | The other player's answer; `REMATCH_GONE`, `REMATCH_EXPIRED` |
| POST | `/battles/:id/rematch/cancel` | — | Rematch | The asker takes it back (also on leaving the result screen) |

Rematch: `{ status: none|pending|accepted|declined|expired|cancelled, requestedByYou, cancelReason: withdrawn|busy|null, newBattleId, windowEndsAt, rated, series: { you, them, draws }, serverTime }`. `GET /battles/:id` also returns `battle.rematchOf` and `battle.series`.

Challenge: `{ id, status: pending|accepted|declined|expired|cancelled, cancelReason, difficulty, minutes, expiresAt, battleId, isChallenger, challenger, challenged, serverTime }`.

Room: `{ id, code, status: open|started|closed|expired, game: code|rush, difficulty, minutes, rounds, expiresAt, battleId, rushMatchId, isHost, host, guest, serverTime }`, where host and guest are `{ userId, username, avatar, rating }`. `POST /rooms` with `{ game: "rush", difficulty, rounds: 5|10|15 }` makes an Output Rush room; starting it sets `rushMatchId` instead of `battleId`. `GET /battles/:id` also returns `battle.isRated` and `battle.roomCode`.

### Output Rush (D20)

| Method | Path | Body | Success response | Notes |
|---|---|---|---|---|
| POST | `/rush/join` | — | `{ status: "queued", waitedMs }`, `{ status: "matched", matchId }` or `{ status: "timeout" }` | Quick match by Rush rating; heartbeat every 5 s. `ALREADY_IN_BATTLE` while in a coding battle |
| POST | `/rush/cancel` | — | `{ ok: true }` | |
| GET | `/rush/active` | — | `{ matchId \| null }` | Resume after a reload |
| GET | `/rush/:id` | — | `{ serverTime, match, players, rounds }` | Players only. A round appears when it opens; `answer` only once you answered or it is revealed; the rival's `rivalChoice`/`rivalPoints` and score only after each reveal |
| POST | `/rush/:id/answer` | `{ round: 1-15, choice: 0-3 }` | `{ round, choice, correct, points, answer }` | `ROUND_CLOSED`, `ALREADY_ANSWERED`, `BATTLE_NOT_STARTED`, `BATTLE_NOT_ACTIVE`. Scored by the server clock |
| POST | `/rush/:id/forfeit` | — | `{ ok: true }` | A loss; idempotent |

Scheduled (Cron Trigger, every minute): `finalize_expired_battles()`, `finalize_expired_rush()` and `sweep_stale()`.

### Error format
```json
{ "error": { "code": "COOLDOWN", "message": "Wait 6 seconds before submitting again.", "retryAfterMs": 6000 } }
```

| HTTP | code | Meaning |
|---|---|---|
| 400 | `INVALID_INPUT` | Body failed validation (unknown language, code over 64 KB, ...) |
| 401 | `UNAUTHENTICATED` | Missing or invalid token |
| 403 | `NOT_PARTICIPANT` | User is not in this battle |
| 404 | `NOT_FOUND` | |
| 409 | `ALREADY_IN_BATTLE`, `SUBMISSION_IN_FLIGHT`, `BATTLE_NOT_ACTIVE`, `BATTLE_NOT_STARTED` | State conflicts |
| 429 | `COOLDOWN`, `JUDGE_QUOTA_EXHAUSTED` | Rate or quota limits |
| 502 | `JUDGE_UNAVAILABLE` | Judge0 failed; the submission is not counted |
| 500 | `INTERNAL` | Unexpected; details logged, not returned |

## 2. Direct Supabase access from the client (RLS-protected, read only)

| Data | Source |
|---|---|
| Sign up, sign in, sign out, session | Supabase Auth |
| Username availability | RPC `is_username_available` |
| Leaderboard | views `leaderboard`, `blitz_leaderboard`, `rush_leaderboard` |
| Any user's public profile page (`/u/<username>`) | RPC `get_public_profile` (callable without logging in) |
| Own battle history and rating history | `battles`, `battle_players`, view `rating_history` |
| Own submissions; opponent's final submission after the battle is finished | `submissions` |

## 3. Realtime

| Channel | Type | Payload | Who |
|---|---|---|---|
| `battles` row, filter `id=eq.<battleId>` | Postgres Changes | status, winner, finish reason | participants (RLS) |
| `battle_players` rows, filter `battle_id=eq.<battleId>` | Postgres Changes | attempts, best_passed, language, result, rating_after | participants (RLS) |
| `battle_players` inserts, filter `user_id=eq.<me>` | Postgres Changes | new battle id | the matched user |
| `battle:<battleId>` | Presence (private channel) | online/offline | participants |
| `rush_matches` row and `rush_players` rows of a match | Postgres Changes | status, who has answered which round (never the answer) | the two players (RLS); a hint to refetch `/rush/:id` |
| `lobby` | Presence only (private channel), keyed by user id | players online count shown in the arena | any signed-in player |

Clients never send authoritative data over Realtime.

## 4. Judge provider interface

```ts
interface JudgeProvider {
  execute(req: {
    language: Language;        // python | java | cpp | javascript
    sourceCode: string;
    stdin: string;
    timeLimitMs: number;
    memoryLimitKb: number;
    mockHint?: { index: number; expectedOutput: string }; // mock judge only; never sent to Judge0
  }): Promise<{
    status: "ok" | "compile_error" | "runtime_error" | "time_limit" | "memory_limit" | "internal_error";
    stdout: string;
    compileOutput?: string;
    timeMs?: number;
    memoryKb?: number;
  }>;
}
```
Output comparison (trailing-whitespace-insensitive, line by line) is done in the Worker, so expected outputs are never sent to Judge0.
