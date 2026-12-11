"use client";

import { Fragment, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { DIET_META } from "@/lib/dietaryReport";
import type { Highlight } from "@/lib/sandboxReader";
import type { EventView, ViewGuest, ViewMessage } from "@/lib/view";
import { Badge, I, StatusBadge, clock, dayTime, kindLabel, plural, statusInfo } from "./ui";

export type FilterKey = "all" | "vip" | "responded" | "positive" | "awaiting" | "clarifying" | "declined" | "optout" | "attending" | "waitlisted" | "noreply" | "vip-awaiting" | "no-reply";

type Def = { key: FilterKey; label: string; test: (g: ViewGuest) => boolean; stage: "open" | "closed" | "both" };

const DEFS: Def[] = [
  { key: "all", label: "All guests", test: () => true, stage: "both" },
  { key: "vip", label: "VIPs", test: (g) => g.vip, stage: "both" },
  { key: "responded", label: "Responded", test: (g) => !["INVITED", "NO_REPLY"].includes(g.status), stage: "open" },
  { key: "positive", label: "Positive responses", test: (g) => g.status === "ACCEPTED", stage: "open" },
  { key: "awaiting", label: "Awaiting reply", test: (g) => g.status === "INVITED", stage: "open" },
  { key: "clarifying", label: "Clarification required", test: (g) => g.status === "CLARIFYING", stage: "open" },
  { key: "vip-awaiting", label: "VIPs awaiting", test: (g) => g.vip && ["INVITED", "CLARIFYING"].includes(g.status), stage: "open" },
  { key: "attending", label: "Attending", test: (g) => g.status === "ATTENDING", stage: "closed" },
  { key: "waitlisted", label: "Waitlisted", test: (g) => g.status === "WAITLISTED", stage: "closed" },
  { key: "noreply", label: "No reply", test: (g) => g.status === "NO_REPLY", stage: "closed" },
  { key: "declined", label: "Declined", test: (g) => g.status === "DECLINED", stage: "both" },
  { key: "optout", label: "Opted out", test: (g) => g.opted_out, stage: "both" },
  { key: "no-reply", label: "No reply", test: (g) => g.status === "NO_REPLY", stage: "closed" },
];

export const filterTest = (k: FilterKey) => (DEFS.find((d) => d.key === k) ?? DEFS[0]).test;
export const filterLabel = (k: FilterKey) => (DEFS.find((d) => d.key === k) ?? DEFS[0]).label;

const party = (g: ViewGuest, closed: boolean) => (g.status === "ATTENDING" ? g.seats : ["ACCEPTED", "WAITLISTED"].includes(g.status) ? 1 + g.plus_ones : closed ? 0 : 0);

function seatLabel(g: ViewGuest, v: EventView): string {
  if (v.plan) {
    const mine = v.plan.placements.filter((p) => p.guest_id === g.guest_id);
    if (mine.length) return `${mine[0].table_id} · ${mine.map((p) => p.seat_number).join(", ")}`;
    if (g.status === "ATTENDING") return "Unassigned";
    return "–";
  }
  return g.preferred_table_id ? `Prefers ${g.preferred_table_id}` : "–";
}

function dietShort(g: ViewGuest): string {
  const all = [...g.dietary.guest, ...g.dietary.plus_ones.flat()];
  if (all.length === 0) return "None stated";
  const u = [...new Set(all)];
  return u.map((d) => DIET_META[d]?.label ?? d).slice(0, 3).join(", ") + (u.length > 3 ? ` +${u.length - 3}` : "");
}

export default function Directory({ view, filter, setFilter, onOpen, changed }: { view: EventView; filter: FilterKey; setFilter: (f: FilterKey) => void; onOpen: (id: string) => void; changed: Set<string> }) {
  const [q, setQ] = useState("");
  const closed = view.event.closed;
  const defs = DEFS.filter((d) => d.stage === "both" || (closed ? d.stage === "closed" : d.stage === "open")).filter((d) => d.key !== "no-reply");
  const counts = useMemo(() => Object.fromEntries(DEFS.map((d) => [d.key, view.guests.filter(d.test).length])), [view.guests]) as Record<FilterKey, number>;
  const active = filterTest(filter);
  const needle = q.trim().toLowerCase();
  const rows = view.guests.filter((g) => active(g) && (!needle || g.name.toLowerCase().includes(needle) || g.guest_id.toLowerCase().includes(needle)));

  return (
    <div className="stack">
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "space-between", alignItems: "center" }}>
        <ul className="chips" aria-label="Filter guests">
          {defs
            .filter((d) => d.key === "all" || counts[d.key] > 0 || d.key === filter)
            .map((d) => (
              <li key={d.key}>
                <button type="button" className={`chip${filter === d.key ? " is-on" : ""}`} aria-pressed={filter === d.key} onClick={() => setFilter(d.key)}>
                  {d.label} <i>{counts[d.key]}</i>
                </button>
              </li>
            ))}
        </ul>
        <input className="input" style={{ maxWidth: 240 }} placeholder="Search name or ID" aria-label="Search guests" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="card" style={{ padding: 0 }}>
        {rows.length === 0 ? (
          <div className="empty"><h2>No guests match</h2><p>Try a different filter or clear the search.</p></div>
        ) : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr><th>Guest</th><th>RSVP</th><th>Party</th><th>{closed ? "Seat" : "Table"}</th><th>Dietary</th><th>Last activity</th></tr>
              </thead>
              <tbody key={filter}>
                {rows.map((g) => (
                  <tr key={g.guest_id} className={changed.has(g.guest_id) ? "is-fresh" : ""} tabIndex={0} onClick={() => onOpen(g.guest_id)} onKeyDown={(e) => e.key === "Enter" && onOpen(g.guest_id)}>
                    <td>
                      <div className="who">
                        <b>{g.name} {g.vip && <Badge tone="coral">VIP</Badge>}</b>
                        <span>{g.guest_id}{g.group_label ? ` · ${g.group_label}` : ""}</span>
                      </div>
                    </td>
                    <td><StatusBadge status={g.status} opted={g.opted_out} closed={closed} /></td>
                    <td className="num">{party(g, closed) || "–"}</td>
                    <td className="muted">{seatLabel(g, view)}</td>
                    <td className="muted">{dietShort(g)}</td>
                    <td className="muted">{g.replied_at ? `Replied ${clock(g.replied_at)}` : g.last_email_at ? `Emailed ${clock(g.last_email_at)}` : "Not emailed yet"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="muted small">{plural(rows.length, "guest")} shown. Select a guest to see what they said, what was extracted and what the rules decided.</p>
    </div>
  );
}

function Marked({ text, highlights }: { text: string; highlights: Highlight[] }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  const sorted = [...highlights].sort((a, b) => a.start - b.start).filter((h, i, arr) => i === 0 || h.start >= arr[i - 1].end);
  sorted.forEach((h, i) => {
    if (h.start > at) parts.push(text.slice(at, h.start));
    parts.push(<mark key={i} className={`k-${h.kind === "party" ? "party" : h.kind === "dietary" ? "dietary" : "att"}`}>{text.slice(h.start, h.end)}</mark>);
    at = h.end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

export function explainStatus(g: ViewGuest, v: EventView): string {
  if (g.outcome_reason) return g.outcome_reason;
  const n = 1 + g.plus_ones;
  switch (g.status) {
    case "ACCEPTED":
      return `Said yes as a party of ${n}. A positive reply is not a confirmed seat: seats are given out once, when the window closes${g.vip ? ", VIP parties first" : ", in order of reply time"}.`;
    case "ATTENDING": {
      const step = v.allocation.find((a) => a.guest_id === g.guest_id);
      return `Seated as a party of ${g.seats}${g.vip ? ". VIP parties are allocated first" : ", in reply order"}${step ? `. ${step.seats_after} of ${v.event.capacity} seats used after this party` : ""}.`;
    }
    case "WAITLISTED": {
      const step = v.allocation.find((a) => a.guest_id === g.guest_id);
      return `A party of ${n} did not fit${step ? `: ${v.event.capacity - step.seats_before} seats were left` : ""}. The whole party waits; it is never split.`;
    }
    case "DECLINED":
      return g.opted_out ? "Asked not to be contacted. Declined and never emailed again." : g.clarifications_sent > 0 ? "Counted as declined, including a guest who stayed unclear after the one clarifying email." : "Declined. Not emailed again.";
    case "CLARIFYING":
      return "The reply was unclear, so one clarifying email was sent. If the next reply is still unclear the guest is counted as declined.";
    case "NO_REPLY":
      return g.vip ? "A VIP who never replied. Not counted; the host was told separately and decides." : "Never replied by the deadline. Not counted.";
    default:
      return `Invited. ${g.reminders_sent ? `${plural(g.reminders_sent, "reminder")} sent.` : "No reminder due yet."}`;
  }
}

export function GuestDrawer({ view, id, onClose }: { view: EventView; id: string; onClose: () => void }) {
  const reduced = useReducedMotion();
  const g = view.guests.find((x) => x.guest_id === id);
  const msgs: ViewMessage[] = view.messages.filter((m) => m.guest_id === id).slice().sort((a, b) => a.at.localeCompare(b.at));
  const closed = view.event.closed;
  if (!g) return null;
  const planned = view.venue.seats.filter((s) => s.planned_guest_id === id);
  const placed = view.plan?.placements.filter((p) => p.guest_id === id) ?? [];
  const info = statusInfo(g.status, g.opted_out, closed);
  const people = 1 + g.plus_ones;
  const sandbox = view.mode === "sandbox";

  return (
    <AnimatePresence>
      <motion.div key="scrim" className="scrim" initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onClose} />
      <motion.aside key="drawer" className="drawer" role="dialog" aria-modal="true" aria-label={`${g.name}, guest record`} initial={reduced ? false : { x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
        <div className="drawer-h">
          <div>
            <h2 style={{ font: "800 19px var(--head)" }}>{g.name}</h2>
            <p className="muted small">{g.guest_id}{g.group_label ? ` · ${g.group_label}` : ""}{g.preferred_table_id ? ` · prefers ${g.preferred_table_id}` : ""}</p>
            <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
              {g.vip && <Badge tone="coral">VIP</Badge>}
              <StatusBadge status={g.status} opted={g.opted_out} closed={closed} />
              {sandbox && <Badge tone="iris">Sample data</Badge>}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">{I.close}</button>
        </div>
        <div className="drawer-b">
          <div className="flow">
            <div className="flow-step">
              <span className="flow-n">1</span>
              <p className="flow-t">What the guest said</p>
              {sandbox && g.replies && g.replies.length > 0 ? (
                <div className="stack" style={{ gap: 8 }}>
                  {g.replies.map((r, i) => (
                    <div key={i}>
                      <p className="quote"><Marked text={r.text} highlights={r.highlights} /></p>
                      <p className="muted small" style={{ marginTop: 3 }}>Reply {i + 1}, {r.at_min} min after the first invitation{r.ignored ? ` · ignored (${r.ignored === "late" ? "after the window closed" : "already final"})` : ""}</p>
                    </div>
                  ))}
                </div>
              ) : sandbox ? (
                <p className="muted">No reply yet.</p>
              ) : (() => {
                const said = view.messages.filter((m) => m.guest_id === g.guest_id && m.direction === "IN" && m.body).sort((x, y) => x.at.localeCompare(y.at));
                return said.length > 0 ? (
                  <div className="stack" style={{ gap: 8 }}>
                    {said.map((m, i) => (
                      <div key={m.id}>
                        <p className="quote">{m.body}</p>
                        <p className="muted small" style={{ marginTop: 3 }}>Reply {i + 1}, {dayTime(m.at)}{m.state === "ignored" ? " · not counted (arrived too late)" : ""}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted">No reply yet.</p>
                );
              })()}
            </div>
            <div className="flow-step is-ai">
              <span className="flow-n">2</span>
              <p className="flow-t">What the AI extracted {sandbox && <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}>(sandbox reader, a stand-in for the AI)</span>}</p>
              {g.status === "INVITED" || g.status === "NO_REPLY" ? (
                <p className="muted">Nothing to extract: no reply.</p>
              ) : (
                <dl className="kv">
                  <dt>Attendance</dt>
                  <dd>{["ACCEPTED", "ATTENDING", "WAITLISTED"].includes(g.status) ? "Intends to attend" : g.status === "CLARIFYING" ? "Unclear" : g.opted_out ? "Asked to stop contact" : "Not attending"}</dd>
                  {["ACCEPTED", "ATTENDING", "WAITLISTED"].includes(g.status) && (
                    <>
                      <dt>Party size</dt><dd>{people} ({g.plus_ones === 0 ? "just the guest" : `guest plus ${g.plus_ones}`})</dd>
                      <dt>Dietary, per person</dt>
                      <dd style={{ display: "grid", gap: 2 }}>
                        {Array.from({ length: people }, (_, i) => {
                          const d = i === 0 ? g.dietary.guest : (g.dietary.plus_ones[i - 1] ?? []);
                          return <span key={i}>{i === 0 ? "Guest" : `Guest ${i}`}: {d.length ? d.map((x) => DIET_META[x]?.label ?? x).join(", ") : <span className="muted">None stated</span>}</span>;
                        })}
                      </dd>
                    </>
                  )}
                </dl>
              )}
              {sandbox && g.replies?.some((r) => r.read?.notes.length) && <p className="callout" style={{ marginTop: 8 }}>{g.replies.flatMap((r) => r.read?.notes ?? []).join(" ")}</p>}
            </div>
            <div className="flow-step is-rule">
              <span className="flow-n">3</span>
              <p className="flow-t">What the rules decided</p>
              <p>{explainStatus(g, view)}</p>
              <p className="muted small" style={{ marginTop: 6 }}>{info.hint}</p>
              {sandbox && g.replies && g.replies.length > 1 && (
                <ul className="list" style={{ marginTop: 8 }}>
                  {g.replies.map((r, i) => <li key={i} className="muted small">Reply {i + 1}: {r.explanation}</li>)}
                </ul>
              )}
            </div>
          </div>

          <div>
            <h3 style={{ font: "700 13px var(--head)", marginBottom: 8 }}>Seating</h3>
            <dl className="kv">
              <dt>Host's plan</dt><dd>{planned.length ? planned.map((s) => `${s.table_id} seat ${s.seat_number}`).join(", ") : g.preferred_table_id ? `Prefers table ${g.preferred_table_id}` : "No plan"}</dd>
              <dt>Final seats</dt><dd>{closed ? (placed.length ? placed.map((p) => `${p.table_id} seat ${p.seat_number}`).join(", ") : g.status === "ATTENDING" ? "Attending, not yet placed" : "No seat") : "Decided when the window closes"}</dd>
            </dl>
          </div>

          <div>
            <h3 style={{ font: "700 13px var(--head)", marginBottom: 8 }}>Communication history</h3>
            {msgs.length === 0 ? (
              <p className="muted">No messages yet.</p>
            ) : (
              <ul className="list">
                {msgs.map((m) => (
                  <li key={m.id} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span><Badge tone={m.direction === "IN" ? "iris" : "grey"}>{m.direction === "IN" ? "Received" : "Sent"}</Badge> {kindLabel(m.kind)}</span>
                    <span className="muted small">{dayTime(m.at)}</span>
                  </li>
                ))}
              </ul>
            )}
            <dl className="kv" style={{ marginTop: 10 }}>
              <dt>Reminders</dt><dd>{g.reminders_sent} of 2</dd>
              <dt>Clarification</dt><dd>{g.clarifications_sent ? "One sent" : "None needed"}</dd>
              <dt>Contact</dt><dd>{g.opted_out ? "Opted out: never emailed again" : g.status === "DECLINED" ? "Closed: no more emails" : "Active"}</dd>
            </dl>
          </div>
        </div>
      </motion.aside>
    </AnimatePresence>
  );
}
