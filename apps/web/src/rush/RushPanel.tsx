import { LIMITS, matchWindow, RUSH } from "@code-wars/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { formatClock } from "../battle/useBattle";
import { Avatar } from "../components/Avatar";
import { Button } from "../components/ui";
import { ApiError } from "../lib/api";
import { OnlineBadge } from "../lib/online";
import { CustomPanel } from "../rooms/CustomPanel";
import { useServices } from "../services";

/** The Output Rush mark: a play triangle inside code brackets. */
export function RushMark({ size = 16, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`inline-block flex-none align-[-0.15em] ${className}`}
    >
      <path d="M7 4 2 12l5 8" fill="none" stroke="currentColor" strokeWidth="2.6" />
      <path d="M17 4l5 8-5 8" fill="none" stroke="currentColor" strokeWidth="2.6" />
      <path d="M9.5 7.5v9l7-4.5z" fill="currentColor" />
    </svg>
  );
}

type Search =
  | { status: "idle"; notice?: string; error?: string }
  | { status: "searching"; startedAt: number; waitedMs: number };

function QuickMatch() {
  const { profile } = useAuth();
  const { api, timing } = useServices();
  const navigate = useNavigate();
  const [search, setSearch] = useState<Search>({ status: "idle" });
  const [now, setNow] = useState(() => Date.now());
  const searching = search.status === "searching";
  const searchingRef = useRef(false);
  searchingRef.current = searching;

  const heartbeat = useCallback(async () => {
    try {
      const result = await api.joinRush();
      if (!searchingRef.current) return;
      if (result.status === "matched") {
        searchingRef.current = false;
        navigate(`/rush/${result.matchId}`);
      } else if (result.status === "timeout") {
        setSearch({ status: "idle", notice: "No opponent found this time. Try again." });
      } else {
        setSearch((s) => (s.status === "searching" ? { ...s, waitedMs: result.waitedMs } : s));
      }
    } catch (caught) {
      if (!searchingRef.current) return;
      setSearch({
        status: "idle",
        error: caught instanceof ApiError ? caught.message : "Something went wrong.",
      });
    }
  }, [api, navigate]);

  useEffect(() => {
    if (!searching) return;
    void heartbeat();
    const beat = setInterval(() => void heartbeat(), timing.heartbeatMs);
    const tick = setInterval(() => setNow(Date.now()), timing.tickMs);
    return () => {
      clearInterval(beat);
      clearInterval(tick);
    };
  }, [searching, heartbeat, timing]);

  // Leave the queue if the player navigates away mid-search.
  useEffect(
    () => () => {
      if (searchingRef.current) void api.cancelRush().catch(() => undefined);
    },
    [api],
  );

  async function cancel() {
    setSearch({ status: "idle" });
    try {
      await api.cancelRush();
    } catch {
      // The queue entry expires by itself within seconds.
    }
  }

  const record = profile?.rush;
  const rating = record?.rating ?? LIMITS.initialRating;
  const elapsed = searching ? Math.max(0, now - search.startedAt) : 0;
  const range = searching ? matchWindow(search.waitedMs) : LIMITS.matchWindowStart;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4">
      <section
        aria-label="Your Rush Points"
        className="glow-rush flex w-full items-center gap-3 border border-rush bg-panel px-4 py-3.5"
      >
        {profile ? <Avatar id={profile.avatar} size={48} frame="#B26BFF" decorative /> : null}
        <div className="min-w-0 flex-1">
          <p className="m-0 truncate font-display text-xl leading-tight font-bold">
            {profile?.username ?? "Player"}
          </p>
          {record ? (
            <p className="m-0 font-mono text-xs text-muted">
              Rush · {record.wins} W · {record.losses} L · {record.draws} D
            </p>
          ) : null}
        </div>
        <div className="flex flex-col items-end">
          <span
            className="text-glow-rush font-display text-4xl leading-none font-bold text-rush"
            aria-label={`Rush Points ${rating}`}
          >
            {rating}
          </span>
          <span className="font-mono text-[11px] tracking-widest text-muted uppercase">
            Rush Points
          </span>
        </div>
      </section>

      <OnlineBadge />

      {searching ? (
        <div role="status" className="flex flex-col items-center gap-2 py-4 text-center">
          <span className="font-display text-sm font-bold tracking-[0.2em] text-rush uppercase">
            Searching
          </span>
          <span className="text-glow-rush font-display text-6xl leading-none font-bold text-rush">
            {formatClock(elapsed)}
          </span>
          <span className="font-mono text-sm text-muted">
            Rush Points {rating - range} to {rating + range}
          </span>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setSearch({ status: "searching", startedAt: Date.now(), waitedMs: 0 })}
          className="cut glow-rush flex h-28 w-full max-w-xs cursor-pointer flex-col items-center justify-center gap-1 border-0 bg-rush text-ground transition active:scale-95"
        >
          <RushMark size={34} />
          <span className="font-display text-2xl leading-none font-bold tracking-[0.12em] uppercase">
            Find Rush
          </span>
        </button>
      )}

      {searching ? (
        <Button variant="ghost" className="w-full max-w-xs" onClick={() => void cancel()}>
          Cancel
        </Button>
      ) : (
        <p className="m-0 text-center text-sm text-soft">
          {RUSH.quickRounds} rounds · {RUSH.roundMs / 1000} s each · about 3 minutes
          <br />
          <span className="text-muted">
            Tap what the code prints. Faster right answers score more.
          </span>
        </p>
      )}

      {search.status === "idle" && search.notice ? (
        <p role="status" className="m-0 text-center text-soft">
          {search.notice}
        </p>
      ) : null}
      {search.status === "idle" && search.error ? (
        <p role="alert" className="m-0 text-center text-rival">
          {search.error}
        </p>
      ) : null}
    </div>
  );
}

/** The arena's Output Rush tab: a quick match by Rush Points, or a room with a friend. */
export function RushPanel() {
  const [params, setParams] = useSearchParams();
  const withFriend = params.get("with") === "friend";

  return (
    <div className="flex flex-col gap-4">
      <div
        role="radiogroup"
        aria-label="Opponent"
        className="mx-auto flex w-full max-w-xs border border-line-strong"
      >
        {(
          [
            ["quick", "Quick match"],
            ["friend", "Play a friend"],
          ] as const
        ).map(([key, label]) => {
          const selected = (key === "friend") === withFriend;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() =>
                setParams(key === "friend" ? { mode: "rush", with: "friend" } : { mode: "rush" }, {
                  replace: true,
                })
              }
              className={`h-10 flex-1 cursor-pointer border-0 font-display text-sm font-semibold tracking-[0.08em] uppercase ${
                selected ? "bg-rush text-ground" : "bg-transparent text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
      {withFriend ? <CustomPanel game="rush" /> : <QuickMatch />}
    </div>
  );
}
