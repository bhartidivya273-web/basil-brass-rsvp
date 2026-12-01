"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatIst } from "@/lib/templates";
import type { HostSummary } from "@/lib/hostSummary";

type BoardGuest = {
  guest_id: string;
  status: string;
  seats: number;
  vip: boolean;
  plus_ones: number;
  dietary: { guest: string[]; plus_ones: string[][] };
};

type Status = {
  ok: boolean;
  event: {
    event_id: string;
    name: string;
    status: string;
    capacity: number;
    window_closes_at: string;
    final_sent: boolean;
  } | null;
  lines: string[];
  summary: HostSummary | null;
  guests: BoardGuest[];
};

type TickSummary = {
  ran: boolean;
  skipped?: string;
  invites_sent?: number;
  replies_processed?: number;
  clarifications_sent?: number;
  waiting?: number;
  errors?: string[];
};

export const UPLOADED_EVENT = "basil:uploaded";
const AUTO_REFRESH_MS = 30_000;

const STATUS_LABEL: Record<string, string> = {
  INVITED: "Waiting",
  CLARIFYING: "Clarifying",
  ACCEPTED: "Accepted",
  ATTENDING: "Attending",
  DECLINED: "Declined",
  WAITLISTED: "Waitlisted",
  NO_REPLY: "No reply",
};

function partyDiets(g: BoardGuest): string {
  const seat = (reqs: string[]) => (reqs.length ? reqs.join(", ") : "none");
  if (!["ACCEPTED", "ATTENDING", "WAITLISTED"].includes(g.status)) return "";
  const parts = [`guest: ${seat(g.dietary.guest)}`];
  for (let i = 0; i < g.plus_ones; i++) parts.push(`+${i + 1}: ${seat(g.dietary.plus_ones[i] ?? [])}`);
  return parts.join(" · ");
}

/**
 * The host's live view: totals, seats against capacity, a running dietary summary and one row
 * per guest. Loads only when asked (button or after an upload), then refreshes itself every 30 s,
 * so the page itself stays static. Guest IDs only: this page is public.
 */
export default function StatusBoard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [tick, setTick] = useState<TickSummary | null>(null);
  const [busy, setBusy] = useState<"" | "refresh" | "check">("");
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    const s = (await (await fetch("/api/status", { cache: "no-store" })).json()) as Status;
    setStatus(s);
    setUpdatedAt(new Date());
  }, []);

  const startAuto = useCallback(() => {
    if (timer.current) return;
    timer.current = setInterval(() => void load().catch(() => {}), AUTO_REFRESH_MS);
  }, [load]);

  const refresh = useCallback(async () => {
    setBusy("refresh");
    setError("");
    try {
      await load();
      startAuto();
    } catch {
      setError("Could not load the status. Please try again.");
    } finally {
      setBusy("");
    }
  }, [load, startAuto]);

  async function checkReplies() {
    setBusy("check");
    setError("");
    try {
      setTick((await (await fetch("/api/tick", { method: "POST" })).json()) as TickSummary);
      await load();
      startAuto();
    } catch {
      setError("Could not check replies. Please try again.");
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    const onUpload = () => void refresh();
    window.addEventListener(UPLOADED_EVENT, onUpload);
    return () => {
      window.removeEventListener(UPLOADED_EVENT, onUpload);
      if (timer.current) clearInterval(timer.current);
    };
  }, [refresh]);

  const ev = status?.event;
  const sum = status?.summary;
  const live = sum?.phase === "live";
  const seatPct = sum ? Math.min(100, Math.round((sum.seats / Math.max(1, sum.capacity)) * 100)) : 0;

  return (
    <section className="card board" aria-labelledby="board-heading">
      <div className="board-head">
        <div>
          <h2 id="board-heading">Host view</h2>
          {ev && (
            <p className="event-line">
              <span className="chip">{ev.event_id}</span> {ev.name}{" "}
              <span className={`phase ${live ? "phase-live" : "phase-final"}`}>{live ? "Live" : "Final"}</span>
            </p>
          )}
        </div>
        <div className="board-actions">
          <button type="button" className="secondary" onClick={() => void refresh()} disabled={busy !== ""}>
            {busy === "refresh" ? "Loading…" : status ? "Refresh" : "Show status"}
          </button>
          <button type="button" onClick={() => void checkReplies()} disabled={busy !== ""}>
            {busy === "check" ? "Checking…" : "Check replies now"}
          </button>
        </div>
      </div>

      {!status && !error && (
        <p className="hint">Press “Show status” to see replies, seats and the dietary summary for the current event.</p>
      )}
      {error && <p className="msg error">{error}</p>}
      {status && !ev && <p className="hint">No event yet. Upload a guest list to start.</p>}

      {ev && sum && (
        <>
          <p className="hint">
            {live
              ? `Replies close ${formatIst(new Date(ev.window_closes_at))}. The Final headcount is emailed to the host then.`
              : ev.final_sent
                ? "Closed. The Final headcount has been emailed to the host."
                : "Closed. Sending the Final headcount to the host…"}
          </p>

          <div className="tiles">
            <Tile label="Accepted" value={sum.counts.accepted} tone="ok" />
            <Tile label="Declined" value={sum.counts.declined} tone="bad" />
            {live ? (
              <>
                <Tile label="Clarifying" value={sum.counts.clarifying} tone="warn" />
                <Tile label="Waiting" value={sum.counts.waiting} tone="muted" />
              </>
            ) : (
              <>
                <Tile label="Waitlisted" value={sum.counts.waitlisted} tone="warn" />
                <Tile label="No reply" value={sum.counts.no_reply} tone="muted" />
              </>
            )}
          </div>

          <div className="seats">
            <div className="seats-row">
              <span>
                <strong>{sum.seats}</strong> / {sum.capacity} seats {live ? "requested so far" : "allocated"}
              </span>
              {live && sum.seats > sum.capacity && <span className="warn">Over capacity: seating happens at close</span>}
            </div>
            <div className="bar" aria-hidden="true">
              <div className={`bar-fill ${sum.seats > sum.capacity ? "bar-over" : ""}`} style={{ width: `${seatPct}%` }} />
            </div>
          </div>

          <h3 className="sub">Dietary summary {live ? <span className="muted">(live, before seating)</span> : null}</h3>
          <ul className="diets">
            {sum.dietary.map((d) => (
              <li key={d.term} className={d.count > 0 ? "diet-on" : ""}>
                <span>{d.term}</span>
                <strong>{d.count}</strong>
              </li>
            ))}
          </ul>

          <h3 className="sub">Guests</h3>
          <div className="table-wrap">
            <table className="guests">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Status</th>
                  <th>Party</th>
                  <th>Dietary</th>
                </tr>
              </thead>
              <tbody>
                {status.guests.map((g) => (
                  <tr key={g.guest_id}>
                    <td className="mono">
                      {g.guest_id} {g.vip && <span className="vip">VIP</span>}
                    </td>
                    <td>
                      <span className={`badge s-${g.status.toLowerCase()}`}>{STATUS_LABEL[g.status] ?? g.status}</span>
                    </td>
                    <td className="mono">
                      {g.status === "ATTENDING" ? g.seats : ["ACCEPTED", "WAITLISTED"].includes(g.status) ? 1 + g.plus_ones : "–"}
                    </td>
                    <td className="diet-cell">{partyDiets(g)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <details className="lines-box">
            <summary>Final headcount lines</summary>
            <pre className="lines" aria-label="Guest lines">
              {status.lines.join("\n")}
            </pre>
          </details>
        </>
      )}

      {(tick || updatedAt) && (
        <p className="hint tick" aria-live="polite">
          {tick &&
            (tick.ran
              ? `Checked: ${tick.replies_processed ?? 0} replies handled, ${tick.clarifications_sent ?? 0} clarifications sent${tick.waiting ? `, ${tick.waiting} waiting` : ""}. `
              : `${tick.skipped ?? "Not run."} `)}
          {tick?.errors && tick.errors.length > 0 && <span className="warn">{tick.errors[0]} </span>}
          {updatedAt && <span className="muted">Updated {updatedAt.toLocaleTimeString()} · refreshes every 30 s</span>}
        </p>
      )}
    </section>
  );
}

function Tile({ label, value, tone }: { label: string; value: number; tone: "ok" | "bad" | "warn" | "muted" }) {
  return (
    <div className={`tile tile-${tone}`}>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}
