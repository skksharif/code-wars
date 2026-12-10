# Requirements

Status: **Gate 1 approved 2026-11-14.** Scope and defaults accepted as proposed.
Last updated: 2026-11-14

## 1. Product

A real-time 1v1 competitive coding platform. Two players of similar rating are matched, receive the same problem, and compete under a fixed time limit. The winner gains rating; the loser loses rating.

## 2. Approved stack

| Layer | Technology |
|---|---|
| Frontend | React + Vite + TypeScript, Tailwind CSS, Monaco Editor |
| Backend/API | Cloudflare Workers |
| Database | Supabase PostgreSQL (source of truth) |
| Auth | Supabase Auth |
| Realtime | Supabase Realtime |
| Code execution | External Judge0 API |
| Hosting | Cloudflare Pages + Supabase |
| Languages offered | Python, Java, C++, JavaScript |

Cost target: ₹0/month on free tiers, with one approved exception: Judge0 code execution is pay-per-use and capped (decision D10). No other paid infrastructure without approval.

## 3. MVP scope

### In scope
- Email/password registration and login, unique username, profile page, initial rating 1200
- Ranked 1v1 matchmaking: Find Battle, cancel, one active battle per user
- Battle room: problem statement, Monaco editor, language selection, server-authoritative countdown, opponent status, live updates, result screen
- Run (sample tests) and Submit (hidden tests) via the Worker and Judge0
- ELO rating updates, rating history, global leaderboard
- Battle history: opponent, problem, submission results, rating change
- Seed set of original stdin/stdout problems with sample and hidden tests (50 delivered: 20 easy, 18 medium, 12 hard; problems 1-15 are in `supabase/seed/problems.ts`, 16-50 in `supabase/seed/problems-extra.ts`)

### Out of scope (later)
- Friend challenges, rematch, private tournaments, chat, spectating
- OAuth logins, admin UI for problems, anti-plagiarism, mobile-optimised editor

## 4. Battle rules

### Approved (2026-11-14)
- **Win condition:** the first player whose submission passes every hidden test wins immediately and the battle ends.
- **Time-up with no full solve:** the player whose best submission passed more hidden tests wins. Equal scores are a draw, rated with ELO draw maths.
- **Opponent visibility:** online/offline, chosen language, submission attempts, and hidden tests passed by their best submission. Opponent code is never shown during a battle; after it finishes, each player can view the other's final submission.
- **Judge0 source:** hosted free tier, 5–6 hidden tests per problem, with a mock judge for development and automated tests.

### Defaults (approved 2026-11-14)
| Topic | Proposal |
|---|---|
| Battle length | 15 minutes, one problem, difficulty chosen from the players' average rating |
| Match range | ±100 rating, widening by 50 every 10 s, 60 s queue timeout |
| ELO | K=32, no placement matches |
| Submissions | Unlimited, 10 s cooldown, one in flight per user, no wrong-answer penalty |
| Run on sample tests | Allowed, rate-limited more tightly than Submit |
| Hidden test feedback | Verdict and passed/total only; never inputs or expected outputs |
| Disconnect | Battle continues, timer keeps running, player can rejoin; no instant forfeit |
| Leaving | Explicit Forfeit button counts as a loss |
| Editor | Code autosaved locally per battle; paste allowed |
| Email verification | Off for MVP |
| Language versions | Fixed Judge0 versions of Python 3, Java, C++ (GCC), JavaScript (Node) |

## 5. Non-functional requirements
- The client is never trusted for scores, timers, winners or ratings.
- Hidden tests and API credentials are never exposed to the client.
- Critical operations (match creation, battle completion, rating updates) are atomic in Postgres.
- No duplicate active matches, duplicate in-flight submissions, or duplicate rating updates.
- Secrets only in environment variables.

## 6. Technical risks
1. **Judge0 quota.** Hosted free tier is small (about 50 executions/day, to be verified at Gate 2); each test case is one execution. Limits real battles per day.
2. **No long-lived Worker state.** Battle expiry must be enforced from the database (deadline plus scheduled sweep).
3. **Workers free-tier limits.** 10 ms CPU and 50 subrequests per request; Judge0 calls must be batched.
4. **Races.** Matchmaking and battle completion need atomic Postgres functions with row locks.
5. **Supabase free tier.** Project pauses after about a week idle; Realtime connection and message caps.
6. **Hidden test leakage.** Test tables must be unreadable by clients under RLS.
7. **Cheating.** Outside help and second accounts are not addressed in the MVP.

## 7. Decision log

| # | Decision | Reason | Alternatives | Status |
|---|---|---|---|---|
| D1 | First full solve wins instantly | Simple, tense, easy to make server-authoritative | Best score at time-up; solve then execution speed | Approved 2026-11-14 |
| D2 | At time-up, more hidden tests passed wins; equal is a draw | Rewards partial progress | Always a draw; no rating change | Approved 2026-11-14 |
| D3 | Opponent view: status and test progress, never code | Competitive pressure without enabling copying | Status only; live code view | Approved 2026-11-14 |
| D4 | Hosted Judge0 free tier plus mock judge | Keeps cost at ₹0 | Self-hosted Judge0; decide after research | Approved 2026-11-14 |
| D7 | Every Submit runs all hidden tests | Exact partial score | Stop at first failure | Approved 2026-11-14 |
| D8 | Reveal final submissions to both players after the battle | Learning value | Keep private | Approved 2026-11-14 |
| D9 | UI direction: neon esports (black, cyan for the player, pink for the opponent, angular type) with versus-style lobby, top versus bar in the battle room, split result screen, podium rankings | Product owner rejected the first calmer dark design | Blue and orange arena design; light, terminal or playful styles | Approved 2026-11-14 |
| D10 | Hosted Judge0 on the pay-per-use Basic plan ($0.0017 per run), capped by the daily execution limit (50 a day, about ₹215 a month worst case) | The free 50-a-day plan no longer exists; product owner accepted a small capped cost on 2026-11-15 | Mock judge only; self-hosted Judge0; another execution service | Approved 2026-11-15 |
| D11 | Language versions: Python 3.12, Java 17, C++ GCC 14.1, JavaScript Node 22 | Modern versions offered by Judge0 | Newest of everything; the older defaults | Approved 2026-11-15 |
| D12 | Public GitHub repository at github.com/skksharif/code-wars, including seed data with hidden tests | Product owner decision on 2026-11-15, aware that players can read the answers | Private repository; move hidden tests out of the repository first | Approved 2026-11-15 (supersedes the private-repo decision of 2026-11-14) |
| D13 | Judge daily cap raised from 50 to 200 executions (about 10–20 battles a day; worst case about ₹30 a day) | Product owner asked to raise capacity on 2026-11-15 | Keep 50; 500; 1000 | Approved 2026-11-15 |
| D14 | Public player profile at /u/<username> in the "player trading card" style (option B), with five rank tiers (Bronze <1100, Silver, Gold 1300, Platinum 1500, Diamond 1700+); no profile editing; email, code and problem titles never shown | Product owner chose option B on 2026-11-15; other choices are the proposed defaults | Options A, C, D; private profiles | Approved 2026-11-15 |
| D15 | Six built-in original avatars (Cipher, Kernel, Vector, Nova, Pixel, Echo), chosen on your own profile; assigned automatically at sign-up; no uploads | Product owner approved the avatar design on 2026-11-15 | Letter avatars; photo uploads | Approved 2026-11-15 |
| D16 | Custom matches with a friend: the host creates a room (difficulty Any/Easy/Medium/Hard, 10/15/30 minutes) and shares a 6-character code (no 0/O, 1/I/L; case-insensitive) or a /join/CODE link; one open room per player; open rooms expire after 30 minutes; only the host starts; the server picks the problem at start; custom battles are unrated (no rating or W/L/D change, kept out of public profile statistics, tagged CUSTOM in your own history); Rematch makes a new room with the same friend and settings | Product owner approved the custom match design on 2026-11-16 | Rated custom matches; auto-start when the friend joins; longer-lived codes | Approved 2026-11-16 |
| D17 | Overtime: the first player to pass every hidden test wins at once with their full rating gain (and is free to leave or play again); the other player gets a non-blocking offer to keep coding or give up, with 2 minutes of overtime (never past the original end time). Solving in overtime halves their rating loss (rounded in their favour); giving up or running out of time is the normal loss. The winner's code stays hidden until the overtime ends. Same flow, without rating, in custom matches | Product owner chose option C, 2 minutes, half the loss for the loser and no change for the winner on 2026-11-16 | Instant finish; practice-only continue; full timer for both; photo-finish draws | Approved 2026-11-16 |
| D18 | Friends and challenges: friend requests by username or from a profile, accepted by the other player (max 100 friends, 20 unanswered outgoing requests, no re-request for 24 hours after a decline); Friends page with online / in a battle / offline and head-to-head record; challenge an online friend (difficulty and time as in custom rooms), 30 seconds to accept, unrated battle starts on Accept; players in a battle can neither be challenged nor challenge, and entering any battle cancels pending challenges; bell for friend requests; live pop-ups for challenges. No blocking and no "notify me when free" in this version | Product owner chose unrated, head-to-head only, 30 seconds and username + profile on 2026-11-16 | Rated friend battles; challenges to offline friends; blocking; invite links | Approved 2026-11-16 |
| D19 | After every battle, a "What next?" panel: Rematch (starts only when both players press it, within 60 seconds of the battle ending; a "no thanks" ends it for that battle; starting another battle or leaving the result screen ends a pending request), Add friend, Find new battle, and whether the opponent is still there. A rematch is the same kind of battle (ranked stays ranked, custom stays unrated), with a new problem of the same difficulty and the same time limit; ranked rematches between the same two players count for rating at most 2 times in 24 hours, then unrated. The get-ready screen shows "Rematch · game N" and the series score for the last 24 hours. Replaces the room-based rematch of custom matches | Product owner approved the design on 2026-11-17 | Room-based rematch; all rematches unrated; unlimited ranked rematches | Approved 2026-11-17 |
| D20 | Output Rush, a tap-to-answer game for phones: each round shows a short original snippet (Python, JavaScript, Java or C++) and 4 answers (what it prints, or "Error"); 12 s to answer and a 3 s reveal on a fixed server clock; a right answer scores 100 + up to 100 for speed, wrong or missing 0; one final answer per round; higher total wins, equal is a draw. While a round is open you see only that the rival has answered. Quick match (10 rounds) changes a separate Rush rating ("Rush Points", from 1200, K=32, own record and leaderboard); friend rooms with a code pick 5/10/15 rounds and a preferred difficulty and are unrated. Leaving is a loss. A player is in one coding battle or one Rush match at a time. No Judge0 cost. Team play (2v2/3v3) is a later step | Product owner chose Output Rush, a separate rating and private rooms on 2026-12-10, with 1v1 first | Bug Hunt, Code Tug-of-War, Puzzle Builder; lifetime points; queue filters | Approved 2026-12-10 |
| D5 | MVP scope as in section 3 | Smallest complete competitive loop | Include friend challenges or rematch | Approved 2026-11-14 |
| D6 | Defaults table in section 4 | Sensible starting values | Email verification on; other values | Approved 2026-11-14 |
