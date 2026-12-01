"use client";

import { useCallback, useEffect, useState } from "react";
import { formatIst } from "@/lib/templates";

type Status = {
  ok: boolean;
  database: string;
  event: {
    event_id: string;
    name: string;
    status: string;
    capacity: number;
    window_closes_at: string;
    final_sent: boolean;
  } | null;
  lines: string[];
};

type TickSummary = {
  ran: boolean;
  skipped?: string;
  invites_sent?: number;
  replies_processed?: number;
  replies_ignored?: number;
  clarifications_sent?: number;
  waiting?: number;
  errors?: string[];
};

export const UPLOADED_EVENT = "basil:uploaded";

/**
 * The current event, printed exactly as the Final headcount will print it (G001 | STATUS | SEATS).
 * Loads only when asked (button or after an upload), so the page itself stays static.
 */
export default function StatusBoard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [tick, setTick] = useState<TickSummary | null>(null);
  const [busy, setBusy] = useState<"" | "refresh" | "check">("");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setBusy("refresh");
    setError("");
    try {
      setStatus((await (await fetch("/api/status", { cache: "no-store" })).json()) as Status);
    } catch {
      setError("Could not load the status. Please try again.");
    } finally {
      setBusy("");
    }
  }, []);

  async function checkReplies() {
    setBusy("check");
    setError("");
    try {
      setTick((await (await fetch("/api/tick", { method: "POST" })).json()) as TickSummary);
      setStatus((await (await fetch("/api/status", { cache: "no-store" })).json()) as Status);
    } catch {
      setError("Could not check replies. Please try again.");
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    const onUpload = () => void refresh();
    window.addEventListener(UPLOADED_EVENT, onUpload);
    return () => window.removeEventListener(UPLOADED_EVENT, onUpload);
  }, [refresh]);

  const ev = status?.event;
  return (
    <section className="card board" aria-labelledby="board-heading">
      <div className="board-head">
        <h2 id="board-heading">Status board</h2>
        <div className="board-actions">
          <button type="button" className="secondary" onClick={() => void refresh()} disabled={busy !== ""}>
            {busy === "refresh" ? "Loading…" : "Show status"}
          </button>
          <button type="button" onClick={() => void checkReplies()} disabled={busy !== ""}>
            {busy === "check" ? "Checking…" : "Check replies now"}
          </button>
        </div>
      </div>

      {!status && !error && <p className="hint">Press “Show status” to see the current event.</p>}
      {error && <p className="msg error">{error}</p>}

      {status && !ev && <p className="hint">No event yet. Upload a guest list to start.</p>}
      {ev && (
        <>
          <p className="hint">
            <strong>{ev.event_id}</strong> · {ev.name} · capacity {ev.capacity} ·{" "}
            {ev.status === "RUNNING" ? `replies close ${formatIst(new Date(ev.window_closes_at))}` : "closed"}
          </p>
          <pre className="lines" aria-label="Guest lines">
            {status.lines.join("\n")}
          </pre>
        </>
      )}

      {tick && (
        <p className="hint tick" aria-live="polite">
          {tick.ran
            ? `Checked: ${tick.replies_processed ?? 0} replies handled, ${tick.clarifications_sent ?? 0} clarifications sent, ${tick.invites_sent ?? 0} invitations retried${tick.waiting ? `, ${tick.waiting} waiting` : ""}.`
            : (tick.skipped ?? "Not run.")}
          {tick.errors && tick.errors.length > 0 && <span className="warn"> {tick.errors[0]}</span>}
        </p>
      )}
    </section>
  );
}
