"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { HOST_KINDS } from "@/lib/controlRoom";
import { DIET_META } from "@/lib/dietaryReport";
import type { EventView, ViewGuest, ViewMessage } from "@/lib/view";
import { Badge, StatusBadge, clock, dayTime, kindLabel } from "./ui";

type Conv = { id: string; name: string; guest: ViewGuest | null; msgs: ViewMessage[] };
type F = "all" | "replies" | "clarify" | "ignored" | "waiting";

function Marked({ text, ranges }: { text: string; ranges: { start: number; end: number; kind: string }[] }) {
  const out: React.ReactNode[] = [];
  let at = 0;
  [...ranges].sort((a, b) => a.start - b.start).filter((h, i, a) => i === 0 || h.start >= a[i - 1].end).forEach((h, i) => {
    if (h.start > at) out.push(text.slice(at, h.start));
    out.push(<mark key={i} className={`k-${h.kind === "party" ? "party" : h.kind === "dietary" ? "dietary" : "att"}`}>{text.slice(h.start, h.end)}</mark>);
    at = h.end;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

const dietText = (d: string[]) => (d.length ? d.map((x) => DIET_META[x]?.label ?? x).join(", ") : "none stated");

/** One short line for the conversation list: the guest's own words when the last message is a reply. */
function preview(m: ViewMessage): string {
  const text = (m.body ?? "").replace(/\s+/g, " ").trim();
  if (m.direction === "IN" && text) return `“${text.slice(0, 90)}${text.length > 90 ? "…" : ""}”`;
  return `${kindLabel(m.kind)}${m.subject ? ` · ${m.subject}` : ""}`;
}

/**
 * Live replies: what the system made of this reply, from what happened next. The next email to
 * the guest says if it asked for clarification; the latest reply carries the recorded outcome.
 */
function liveOutcome(m: ViewMessage, msgs: ViewMessage[], g: ViewGuest, closed: boolean): { tone: "ok" | "warn" | "bad" | "grey"; title: string; lines: string[] } {
  if (m.state === "ignored") return { tone: "grey", title: "Not counted", lines: [m.kind === "LATE" ? "It arrived after the RSVP window closed." : "It arrived after the Final headcount was sent."] };
  const i = msgs.indexOf(m);
  const after = msgs.slice(i + 1);
  const nextOut = after.find((x) => x.direction === "OUT");
  const laterReply = after.some((x) => x.direction === "IN" && x.kind === "REPLY");
  if (nextOut?.kind === "CLARIFICATION") return { tone: "warn", title: "Unclear: asked once more", lines: ["The reply didn't say clearly whether they are coming, so one clarifying email was sent."] };
  if (laterReply) return { tone: "grey", title: "Superseded", lines: ["A later reply from this guest replaced this one."] };
  if (g.opted_out) return { tone: "bad", title: "Asked to stop", lines: ["Recorded as declined. No further emails are sent to this guest."] };
  const coming = ["ACCEPTED", "ATTENDING", "WAITLISTED"].includes(g.status);
  if (coming) {
    const lines = [`Party of ${1 + g.plus_ones} (${g.plus_ones ? `guest + ${g.plus_ones}` : "just the guest"})`, `Guest's diet: ${dietText(g.dietary.guest)}`];
    g.dietary.plus_ones.forEach((d, k) => lines.push(`Guest ${k + 1}'s diet: ${dietText(d)}`));
    if (g.status === "ATTENDING") lines.push(`Seated: ${g.seats} ${g.seats === 1 ? "seat" : "seats"} confirmed.`);
    else if (g.status === "WAITLISTED") lines.push("Waitlisted: the venue was full when seats were given out.");
    else if (!closed) lines.push("Seats are given out when the RSVP window closes.");
    return { tone: "ok", title: "Coming", lines };
  }
  if (g.status === "DECLINED") return { tone: "bad", title: "Not coming", lines: ["Recorded as declined."] };
  if (g.status === "CLARIFYING") return { tone: "warn", title: "Unclear: asked once more", lines: ["Waiting for an answer to the clarifying email."] };
  return { tone: "grey", title: "Recorded", lines: [] };
}

/** A conversation inbox: one thread per guest, the whole journey in order, with what the AI extracted and what the rules decided beside each reply. */
export default function Comms({ view, openGuest }: { view: EventView; openGuest: (id: string) => void }) {
  const sandbox = view.mode === "sandbox";
  const [f, setF] = useState<F>("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);

  const convs: Conv[] = useMemo(() => {
    const map = new Map<string, Conv>();
    for (const g of view.guests) map.set(g.guest_id, { id: g.guest_id, name: g.name, guest: g, msgs: [] });
    map.set("host", { id: "host", name: "Host reports", guest: null, msgs: [] });
    for (const m of view.messages) (map.get(m.guest_id ?? "host") ?? map.get("host")!).msgs.push(m);
    for (const c of map.values()) c.msgs.sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
    return [...map.values()].filter((c) => c.msgs.length > 0).sort((a, b) => b.msgs[b.msgs.length - 1].at.localeCompare(a.msgs[a.msgs.length - 1].at));
  }, [view]);

  const pass = (c: Conv) => {
    if (f === "all") return true;
    if (f === "replies") return c.msgs.some((m) => m.kind === "REPLY");
    if (f === "clarify") return c.msgs.some((m) => m.kind === "CLARIFICATION");
    if (f === "ignored") return c.msgs.some((m) => m.state === "ignored");
    return c.guest?.status === "INVITED";
  };
  const needle = q.trim().toLowerCase();
  const list = convs.filter((c) => pass(c) && (!needle || c.name.toLowerCase().includes(needle) || c.id.toLowerCase().includes(needle)));
  const active = convs.find((c) => c.id === sel) ?? list[0] ?? null;
  // Open a conversation at its latest message, like a mail app.
  const pane = useRef<HTMLDivElement>(null);
  const activeId = active?.id;
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = pane.current.scrollHeight;
  }, [activeId]);

  const FILTERS: { k: F; l: string }[] = [
    { k: "all", l: "All" },
    { k: "replies", l: "Replies" },
    { k: "clarify", l: "Clarifications" },
    { k: "ignored", l: "Ignored or late" },
    { k: "waiting", l: "Awaiting reply" },
  ];

  const count = (k: string) => view.messages.filter((m) => m.kind === k).length;
  const sentTotal = view.messages.filter((m) => m.direction === "OUT").length;
  const replyTotal = view.messages.filter((m) => m.direction === "IN").length;
  const waiting = view.guests.filter((g) => g.status === "INVITED").length;
  const SUMMARY: { l: string; n: number }[] = [
    { l: "Invitations", n: count("INVITATION") },
    { l: "Reminders", n: count("REMINDER") },
    { l: "Clarifications", n: count("CLARIFICATION") },
    { l: "Confirmations", n: count("CONFIRMATION") },
    { l: "Waitlist notes", n: count("WAITLIST") },
    { l: "To the host", n: count("FINAL_HEADCOUNT") + count("ESCALATION") },
  ];

  return (
    <div className="stack">
      <div className="card" style={{ padding: "12px 16px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 22px", alignItems: "baseline" }}>
          <span><b style={{ font: "800 20px var(--head)" }}>{sentTotal}</b> <span className="muted">emails sent</span></span>
          <span><b style={{ font: "800 20px var(--head)" }}>{replyTotal}</b> <span className="muted">replies received</span></span>
          <span><b style={{ font: "800 20px var(--head)" }}>{waiting}</b> <span className="muted">still awaiting a reply</span></span>
          <span className="muted small">{SUMMARY.filter((x) => x.n > 0).map((x) => `${x.l} ${x.n}`).join(" · ")}</span>
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "space-between", alignItems: "center" }}>
        <ul className="chips" aria-label="Filter conversations">
          {FILTERS.map((x) => (
            <li key={x.k}><button type="button" className={`chip${f === x.k ? " is-on" : ""}`} aria-pressed={f === x.k} onClick={() => setF(x.k)}>{x.l}</button></li>
          ))}
        </ul>
        <input className="input" style={{ maxWidth: 240 }} placeholder="Search guests" aria-label="Search conversations" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="muted small">{sandbox ? "Sample data: emails are simulated and never sent." : "Every email exactly as it was sent, and every reply exactly as the guest wrote it (email addresses hidden). A sent email means the mail server accepted it; delivery to the guest's inbox is not confirmed."}</p>

      <div className="inbox">
        <div className="inbox-l" role="list" aria-label="Conversations">
          {list.length === 0 && <div className="empty"><h2>No conversations</h2><p>Try another filter.</p></div>}
          {list.map((c) => {
            const last = c.msgs[c.msgs.length - 1];
            return (
              <button key={c.id} type="button" role="listitem" className={`conv${active?.id === c.id ? " is-on" : ""}`} onClick={() => setSel(c.id)}>
                <span className="conv-top"><span>{c.name}</span><span className="muted small">{clock(last.at)}</span></span>
                <span className="conv-p">{last.direction === "IN" ? "Replied: " : "Sent: "}{preview(last)}</span>
                {c.guest && <span><StatusBadge status={c.guest.status} opted={c.guest.opted_out} closed={view.event.closed} /></span>}
              </button>
            );
          })}
        </div>

        <div className="inbox-r" ref={pane}>
          {!active ? (
            <div className="empty"><h2>Select a conversation</h2><p>Every email sent to a guest and every reply, in order.</p></div>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <h2 style={{ font: "800 17px var(--head)" }}>{active.name}</h2>
                  <p className="muted small">{active.guest ? `${active.guest.guest_id} · Invitation → reminders → reply → clarification → outcome` : "Emails sent to the host only"}</p>
                </div>
                {active.guest && <button type="button" className="btn btn-quiet btn-sm" onClick={() => openGuest(active.id)}>Open guest record</button>}
              </div>
              {active.msgs.map((m, idx) => {
                const rec = m.kind === "REPLY" || m.state === "ignored" ? active.guest?.replies?.find((r) => r.text === m.body) : undefined;
                // Guests' replies and the newest email stay open; earlier emails we sent fold to one line.
                const fold = m.direction === "OUT" && !!active.guest && idx < active.msgs.length - 1;
                const head = (
                  <div className="msg-h">
                    <span><Badge tone={m.direction === "IN" ? "iris" : HOST_KINDS.has(m.kind) ? "coral" : "grey"}>{m.direction === "IN" ? "Received" : HOST_KINDS.has(m.kind) ? "Sent to host" : "Sent to guest"}</Badge> <b>{kindLabel(m.kind)}</b></span>
                    <span>{dayTime(m.at)} · {m.state === "simulated" ? "Simulated" : m.state === "ignored" ? "Ignored" : m.direction === "IN" ? "Received" : "Sent"}</span>
                  </div>
                );
                const body = m.body ? <div className="msg-b" style={m.kind === "FINAL_HEADCOUNT" ? { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5 } : undefined}>{rec && m.direction === "IN" ? <Marked text={m.body} ranges={rec.highlights} /> : m.body}</div> : <p className="muted small">No text was stored for this email.</p>;
                return (
                  <div key={m.id} className="stack" style={{ gap: 8 }}>
                    {fold ? (
                      <details className="msg out msg-fold">
                        <summary>
                          {head}
                          {m.subject && <b style={{ fontSize: 13.5 }}>{m.subject}</b>}
                          <span className="muted small msg-more">Show email</span>
                        </summary>
                        {body}
                      </details>
                    ) : (
                    <div className={`msg ${m.direction === "IN" ? "in" : "out"}`}>
                      {head}
                      {m.subject && <b style={{ fontSize: 13.5 }}>{m.subject}</b>}
                      {body}
                      {m.note && <p className="callout warn small">{m.note}</p>}
                    </div>
                    )}
                    {!sandbox && m.direction === "IN" && active.guest && (() => {
                      const o = liveOutcome(m, active.msgs, active.guest, view.event.closed);
                      return (
                        <div className="card" style={{ maxWidth: 560, marginLeft: "auto", borderColor: "#dccff1", background: "#fbf8ff", padding: "10px 14px" }}>
                          <div className="card-h" style={{ marginBottom: o.lines.length ? 6 : 0 }}><h3 style={{ fontSize: 14 }}>What we understood</h3><Badge tone={o.tone === "ok" ? "ok" : o.tone === "warn" ? "warn" : o.tone === "bad" ? "bad" : "grey"}>{o.title}</Badge></div>
                          {o.lines.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5 }}>{o.lines.map((l, k) => <li key={k}>{l}</li>)}</ul>}
                        </div>
                      );
                    })()}
                    {rec && (
                      <div className="grid-2e" style={{ maxWidth: 760 }}>
                        <div className="card" style={{ borderColor: "#dccff1", background: "#fbf8ff" }}>
                          <div className="card-h"><h3>What the AI extracted</h3><Badge tone="iris">Sandbox reader</Badge></div>
                          {rec.interpretation && !rec.ignored ? (
                            <dl className="kv" style={{ gridTemplateColumns: "6.5em minmax(0,1fr)" }}>
                              <dt>Intent</dt><dd>{{ accept: "Attending", decline: "Declining", unsubscribe: "Stop contact", unclear: "Unclear" }[rec.interpretation.intent]}</dd>
                              {rec.interpretation.intent === "accept" && <><dt>Party size</dt><dd>{1 + rec.interpretation.plus_ones}</dd><dt>Dietary</dt><dd>{[rec.interpretation.guest_dietary, ...rec.interpretation.plus_one_dietary].map((d, i) => `${i ? `Guest ${i}` : "Guest"}: ${d.length ? d.map((x) => DIET_META[x]?.label ?? x).join(", ") : "none stated"}`).join(" · ")}</dd></>}
                            </dl>
                          ) : rec.optOutDetected ? <p>Caught by code before the AI was asked: a request to stop contact.</p> : <p className="muted">Not read: the rules already knew what to do.</p>}
                          {rec.read?.notes.length ? <p className="muted small" style={{ marginTop: 6 }}>{rec.read.notes.join(" ")}</p> : null}
                        </div>
                        <div className="card" style={{ borderColor: "#ffd0c8", background: "#fffaf9" }}>
                          <div className="card-h"><h3>What the rules decided</h3><Badge tone="coral">Deterministic</Badge></div>
                          <p>{rec.explanation}</p>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
