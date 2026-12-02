"use client";

import { useState } from "react";
import type { EventView } from "@/lib/view";
import { Badge, dayTime, kindLabel } from "./ui";

const RELATED: Record<string, string[]> = { invited: ["INVITATION"], rem1: ["REMINDER"], rem2: ["REMINDER"], escalated: ["ESCALATION"], report: ["FINAL_HEADCOUNT"], host: ["FINAL_HEADCOUNT"], allocated: ["CONFIRMATION", "WAITLIST"] };

/** The automation, made visible: what has happened, what is happening, what is scheduled. Times are real; nothing is invented. */
export default function Activity({ view }: { view: EventView }) {
  const [open, setOpen] = useState<string | null>(null);
  const names = new Map(view.guests.map((g) => [g.guest_id, g.name]));
  return (
    <div className="grid-2">
      <section className="card" aria-labelledby="act-h">
        <div className="card-h"><h2 id="act-h">Event lifecycle</h2><p>{view.mode === "sandbox" ? "Simulated clock" : "Runs without the dashboard open"}</p></div>
        <ol className="tl">
          {view.milestones.map((m) => {
            const rel = RELATED[m.key];
            const msgs = rel ? view.messages.filter((x) => rel.includes(x.kind)).sort((a, b) => a.at.localeCompare(b.at)) : [];
            const expandable = msgs.length > 0 || !!m.detail;
            return (
              <li key={m.key} className={`tl-${m.state}`}>
                <span className="tl-dot" aria-hidden="true">{m.state === "done" ? "✓" : m.state === "in_progress" ? "●" : ""}</span>
                <div>
                  <button type="button" className="link" style={{ color: "var(--ink)", textAlign: "left" }} onClick={() => setOpen(open === m.key ? null : m.key)} aria-expanded={open === m.key} disabled={!expandable}>
                    <span className="tl-t">{m.label}</span>
                  </button>
                  <div className="muted small">{m.state === "done" ? "Completed" : m.state === "in_progress" ? "In progress" : "Scheduled"}{m.detail ? ` · ${m.detail}` : ""}</div>
                  {open === m.key && msgs.length > 0 && (
                    <ul className="list" style={{ marginTop: 8 }}>
                      {msgs.map((x) => <li key={x.id} className="small"><Badge>{kindLabel(x.kind)}</Badge> {x.guest_id ? names.get(x.guest_id) ?? x.guest_id : "the host"} <span className="muted">· {dayTime(x.at)}</span></li>)}
                    </ul>
                  )}
                </div>
                <span className="tl-w">{m.at && m.state !== "scheduled" ? dayTime(m.at) : m.at ? `Due ${dayTime(m.at)}` : ""}</span>
              </li>
            );
          })}
        </ol>
      </section>
      <aside className="stack">
        <section className="card">
          <div className="card-h"><h2>Next automated action</h2></div>
          <p style={{ fontWeight: 600 }}>{view.nextAction ?? (view.event.closed ? "Nothing further: the event is closed." : "Waiting for the next check.")}</p>
          <p className="muted small" style={{ marginTop: 8 }}>Reminders go out {view.event.reminder_gap_minutes} minutes apart, two at most, and never after the window closes. A clarification is sent once.</p>
        </section>
        <section className="card">
          <div className="card-h"><h2>Safeguards</h2></div>
          <ul className="list small">
            <li>One invitation per guest; duplicates are blocked.</li>
            <li>A reply is processed once, however often the page refreshes.</li>
            <li>Declined and opted-out guests are never emailed again.</li>
            <li>Replies after the window closes are logged and ignored.</li>
            <li>Only guests and the host are contacted, never the caterer.</li>
          </ul>
        </section>
      </aside>
    </div>
  );
}
