"use client";

import { useMemo, useState } from "react";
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

  const FILTERS: { k: F; l: string }[] = [
    { k: "all", l: "All" },
    { k: "replies", l: "Replies" },
    { k: "clarify", l: "Clarifications" },
    { k: "ignored", l: "Ignored or late" },
    { k: "waiting", l: "Awaiting reply" },
  ];

  return (
    <div className="stack">
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "space-between", alignItems: "center" }}>
        <ul className="chips" aria-label="Filter conversations">
          {FILTERS.map((x) => (
            <li key={x.k}><button type="button" className={`chip${f === x.k ? " is-on" : ""}`} aria-pressed={f === x.k} onClick={() => setF(x.k)}>{x.l}</button></li>
          ))}
        </ul>
        <input className="input" style={{ maxWidth: 240 }} placeholder="Search guests" aria-label="Search conversations" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="muted small">{sandbox ? "Sample data: emails are simulated and never sent." : "A sent email means the mail server accepted it. Delivery to the guest's inbox is not confirmed."}</p>

      <div className="inbox">
        <div className="inbox-l" role="list" aria-label="Conversations">
          {list.length === 0 && <div className="empty"><h2>No conversations</h2><p>Try another filter.</p></div>}
          {list.map((c) => {
            const last = c.msgs[c.msgs.length - 1];
            return (
              <button key={c.id} type="button" role="listitem" className={`conv${active?.id === c.id ? " is-on" : ""}`} onClick={() => setSel(c.id)}>
                <span className="conv-top"><span>{c.name}</span><span className="muted small">{clock(last.at)}</span></span>
                <span className="conv-p">{kindLabel(last.kind)}{last.subject ? ` · ${last.subject}` : ""}</span>
                {c.guest && <span><StatusBadge status={c.guest.status} opted={c.guest.opted_out} closed={view.event.closed} /></span>}
              </button>
            );
          })}
        </div>

        <div className="inbox-r">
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
              {active.msgs.map((m) => {
                const rec = m.kind === "REPLY" || m.state === "ignored" ? active.guest?.replies?.find((r) => r.text === m.body) : undefined;
                return (
                  <div key={m.id} className="stack" style={{ gap: 8 }}>
                    <div className={`msg ${m.direction === "IN" ? "in" : "out"}`}>
                      <div className="msg-h">
                        <span><Badge tone={m.direction === "IN" ? "iris" : "grey"}>{m.direction === "IN" ? "Received" : "Sent"}</Badge> <b>{kindLabel(m.kind)}</b></span>
                        <span>{dayTime(m.at)} · {m.state === "simulated" ? "Simulated" : m.state === "ignored" ? "Ignored" : m.direction === "IN" ? "Received" : "Sent"}</span>
                      </div>
                      {m.subject && <b style={{ fontSize: 13.5 }}>{m.subject}</b>}
                      {m.body ? <div className="msg-b">{rec && m.direction === "IN" ? <Marked text={m.body} ranges={rec.highlights} /> : m.body}</div> : <p className="muted small">Email text is not shown on this shared workspace.</p>}
                      {m.note && <p className="callout warn small">{m.note}</p>}
                    </div>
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
