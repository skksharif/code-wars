// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepAnswers, rushPhase } from "../rush/useRush";
import { createFakeAuth, TEST_USER } from "../test/fakeAuth";
import {
  createFakeServices,
  renderWithApp,
  room,
  ROOM_GUEST,
  RUSH_ID,
  rushRound,
  rushState,
  type FakeServices,
} from "../test/fakeServices";

let services: FakeServices;
beforeEach(() => {
  services = createFakeServices();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (path: string) => renderWithApp(createFakeAuth(TEST_USER), services, path);
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

describe("the Rush clock", () => {
  const state = rushState();
  const start = Date.parse(state.match.startsAt);
  it("runs get-ready, then 12 s rounds with 3 s reveals", () => {
    expect(rushPhase(state, start - 4_000)).toEqual({ kind: "ready", leftMs: 4_000 });
    expect(rushPhase(state, start + 1_000)).toEqual({ kind: "open", round: 1, leftMs: 11_000 });
    expect(rushPhase(state, start + 13_000)).toEqual({ kind: "reveal", round: 1, leftMs: 2_000 });
    expect(rushPhase(state, start + 15_000)).toEqual({ kind: "open", round: 2, leftMs: 12_000 });
    expect(rushPhase(state, start + 150_000)).toEqual({ kind: "ending" });
    expect(rushPhase(null, start)).toEqual({ kind: "loading" });
  });
});

describe("refreshing during an answer", () => {
  it("keeps an accepted answer that a stale refresh does not know about yet", () => {
    const answered = rushState({
      rounds: [rushRound(1, 2_000, { yourChoice: 1, yourPoints: 183, answer: 1 })],
      players: rushState().players.map((p) => (p.isYou ? { ...p, score: 183 } : p)),
    });
    const stale = rushState();
    const merged = keepAnswers(stale, answered);
    expect(merged.rounds[0]).toMatchObject({ yourChoice: 1, yourPoints: 183, answer: 1 });
    expect(merged.players[0]!.score).toBe(183);
    // Once the server has it, its numbers are used as they are.
    const fresh = rushState({
      rounds: [rushRound(1, 2_000, { yourChoice: 1, yourPoints: 183, answer: 1 })],
      players: answered.players,
    });
    expect(keepAnswers(fresh, answered)).toBe(fresh);
    // A wrong answer (0 points) is kept too.
    const wrong = rushState({
      rounds: [rushRound(1, 2_000, { yourChoice: 3, yourPoints: 0, answer: 1 })],
    });
    expect(keepAnswers(stale, wrong).rounds[0]).toMatchObject({ yourChoice: 3, yourPoints: 0 });
  });
});

describe("Output Rush in the arena", () => {
  it("finds a quick match and opens it", async () => {
    services.api.joinRush
      .mockResolvedValueOnce({ status: "queued", waitedMs: 0 })
      .mockResolvedValue({ status: "matched", matchId: RUSH_ID });
    open("/arena?mode=rush");

    expect(await screen.findByRole("tab", { name: "Rush", selected: true })).toBeInTheDocument();
    expect(await screen.findByLabelText("Rush Points 1232")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Find Rush/ }));
    expect(await screen.findByRole("button", { name: "Option 2: 6" })).toBeInTheDocument();
    expect(services.api.getRush).toHaveBeenCalledWith(RUSH_ID);
  });

  it("brings a player back to the match they are in", async () => {
    services.api.getActiveRush.mockResolvedValue(RUSH_ID);
    open("/arena");
    expect(await screen.findByText("What does it print?")).toBeInTheDocument();
  });

  it("creates a Rush room with the chosen rounds", async () => {
    services.api.getRoom.mockResolvedValue(room({ game: "rush", rounds: 15, difficulty: "hard" }));
    open("/arena?mode=rush&with=friend");
    await userEvent.click(await screen.findByRole("radio", { name: "Play a friend" }));
    const create = await screen.findByRole("region", { name: "Create a room" });
    // Phones show the settings as chips; open the rounds one.
    await userEvent.click(within(create).getByRole("button", { name: /10 rounds/ }));
    await userEvent.click(within(create).getByRole("radio", { name: "15 rounds" }));
    await userEvent.click(within(create).getByRole("button", { name: "Create room" }));
    expect(services.api.createRushRoom).toHaveBeenCalledWith("any", 15);
    expect(await screen.findByText(/Output Rush · Hard · 15 rounds/)).toBeInTheDocument();
  });

  it("sends both players from a started Rush room to the match", async () => {
    services.api.getRoom.mockResolvedValue(
      room({ game: "rush", rounds: 10, guest: { ...ROOM_GUEST } }),
    );
    services.api.startRoom.mockResolvedValue(
      room({
        game: "rush",
        rounds: 10,
        status: "started",
        rushMatchId: RUSH_ID,
        guest: { ...ROOM_GUEST },
      }),
    );
    open("/room/22222222-2222-4222-8222-222222222222");
    await userEvent.click(await screen.findByRole("button", { name: /Start Rush/ }));
    expect(await screen.findByText("What does it print?")).toBeInTheDocument();
  });
});

describe("playing a round", () => {
  it("shows the snippet and four answers, and locks in a right answer", async () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { ...navigator, vibrate });
    open(`/rush/${RUSH_ID}`);

    expect(await screen.findByText(/print\(x\[-1\] \* 2\)/)).toBeInTheDocument();
    expect(screen.getByText("Python 3.12")).toBeInTheDocument();
    expect(screen.getByRole("timer", { name: /seconds left/ })).toBeInTheDocument();
    expect(screen.getByText("byte_rival is thinking…")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Option 2: 6" }));
    expect(services.api.answerRush).toHaveBeenCalledWith(RUSH_ID, 1, 1);
    expect(await screen.findByText("Correct! +183")).toBeInTheDocument();
    expect(screen.getByLabelText("Your score 183")).toBeInTheDocument();
    expect(vibrate).toHaveBeenCalledWith(35);
    // One answer per round.
    for (const option of screen.getAllByRole("button", { name: /^Option/ })) {
      expect(option).toBeDisabled();
    }
  });

  it("marks a wrong answer and shows the right one", async () => {
    open(`/rush/${RUSH_ID}`);
    await userEvent.click(await screen.findByRole("button", { name: "Option 4: Error" }));
    expect(await screen.findByText("Wrong · 0")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Option 2: right answer/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Option 4: your pick/ })).toBeInTheDocument();
  });

  it("shows when the rival has answered, then their pick at the reveal", async () => {
    services.api.getRush.mockResolvedValue(
      rushState({ rounds: [rushRound(1, 2_000, { rivalAnswered: true })] }),
    );
    open(`/rush/${RUSH_ID}`);
    expect(await screen.findByText("byte_rival answered")).toBeInTheDocument();

    const revealed = rushState({
      match: { ...rushState().match, startsAt: iso(-13_000) },
      rounds: [
        rushRound(1, 13_000, {
          yourChoice: 1,
          yourPoints: 183,
          rivalAnswered: true,
          rivalChoice: 0,
          rivalPoints: 0,
        }),
      ],
    });
    services.api.getRush.mockResolvedValue(revealed);
    act(() => {
      for (const notify of services.rushWatchers) notify();
    });
    expect(await screen.findByText("byte_rival got it wrong")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Option 1: rival's pick/ })).toBeInTheDocument();
    expect(screen.getByText(/Next round in/)).toBeInTheDocument();
  });

  it("counts down before the first round", async () => {
    services.api.getRush.mockResolvedValue(
      rushState({ match: { ...rushState().match, startsAt: iso(8_000) }, rounds: [] }),
    );
    open(`/rush/${RUSH_ID}`);
    expect(await screen.findByRole("timer", { name: /Starting in/ })).toBeInTheDocument();
    expect(screen.getByText(/10 rounds · tap what the code prints/)).toBeInTheDocument();
  });

  it("asks before leaving, and leaving forfeits", async () => {
    open(`/rush/${RUSH_ID}`);
    await userEvent.click(await screen.findByRole("button", { name: "Leave match" }));
    await userEvent.click(screen.getByRole("button", { name: "Stay" }));
    expect(services.api.forfeitRush).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Leave match" }));
    await userEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(services.api.forfeitRush).toHaveBeenCalledWith(RUSH_ID));
  });
});

describe("the result", () => {
  it("shows the winner, scores and the Rush Points change", async () => {
    const base = rushState();
    services.api.getRush.mockResolvedValue({
      ...base,
      match: { ...base.match, status: "finished", winnerId: "user-1", finishReason: "score" },
      players: [
        { ...base.players[0]!, score: 1450, correct: 8, result: "win", ratingAfter: 1248 },
        { ...base.players[1]!, score: 990, correct: 6, result: "loss", ratingAfter: 1194 },
      ],
      rounds: [
        rushRound(1, 20_000, { yourChoice: 1, yourPoints: 183, rivalChoice: 0, rivalPoints: 0 }),
      ],
    });
    open(`/rush/${RUSH_ID}`);
    expect(await screen.findByRole("heading", { name: "Victory" })).toBeInTheDocument();
    expect(screen.getByText("1450")).toBeInTheDocument();
    expect(screen.getByText(/Rush Points 1232 →/)).toHaveTextContent(
      "Rush Points 1232 → 1248 (+16)",
    );
    expect(screen.getByRole("link", { name: "Play again" })).toHaveAttribute(
      "href",
      "/arena?mode=rush",
    );
  });
});

describe("rankings", () => {
  it("has a Rush tab", async () => {
    open("/rankings?mode=rush");
    expect(await screen.findByRole("tab", { name: "Rush", selected: true })).toBeInTheDocument();
    expect(services.leaderboardModes).toContain("rush");
  });
});
