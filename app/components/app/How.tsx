"use client";

import { useMemo, useState } from "react";
import { decide } from "@/lib/decide";
import { DIET_META } from "@/lib/dietaryReport";
import { normaliseInterpretation } from "@/lib/interpretation";
import { isOptOut } from "@/lib/optOut";
import { readReply } from "@/lib/sandboxReader";
import { SAMPLE_CONFIG } from "@/lib/sampleScenario";
import { Badge } from "./ui";
import Signature from "./Signature";

const STAGES = [
  { t: "Upload the guest list", d: "One Excel file. It is checked in full before anyone is emailed." },
  { t: "Understand natural-language replies", d: "AI reads each reply and returns facts: intent, party size, dietary needs." },
  { t: "Apply deterministic rules", d: "Fixed code decides reminders, clarifications, VIP priority, seats and the waitlist." },
  { t: "Deliver one reliable headcount", d: "The host gets one exact report. Every guest has one final outcome." },
];

const SAMPLES = [
  ...SAMPLE_CONFIG.replies.slice(0, 10).map((r) => r.reply_text).filter((t, i, a) => a.indexOf(t) === i),
  "Bringing two colleagues.",
  "Yes, with my family.",
];

/** A short, interactive explanation that runs the real reading and rule code on a sample reply. */
export default function How() {
  const [stage, setStage] = useState(1);
  const [text, setText] = useState(SAMPLES[0]);
  const now = new Date("2026-12-02T09:10:00Z");
  const out = useMemo(() => {
    const optOut = isOptOut(text);
    const facts = { receivedAt: now, windowClosesAt: new Date(now.getTime() + 35 * 60_000), now, optOut };
    const g = { status: "INVITED" as const, clarifications_sent: 0 };
    let d = decide(g, facts, null);
    const read = optOut ? null : readReply(text);
    const label = read ? normaliseInterpretation(read.raw) : null;
    if (d.action === "needs_label") d = decide(g, facts, label);
    return { optOut, read, label, d };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const marked = (() => {
    const parts: React.ReactNode[] = [];
    let at = 0;
    (out.read?.highlights ?? []).forEach((h, i) => {
      if (h.start > at) parts.push(text.slice(at, h.start));
      parts.push(<mark key={i} className={`k-${h.kind === "party" ? "party" : h.kind === "dietary" ? "dietary" : "att"}`}>{text.slice(h.start, h.end)}</mark>);
      at = h.end;
    });
    parts.push(text.slice(at));
    return parts;
  })();

  const decision = out.d.action === "update" ? out.d : null;
  return (
    <div className="stack">
      <h1 className="sr-only">How it works</h1>
      <div className="grid-2">
        <section className="card">
          <ol className="steps" aria-label="How it works" style={{ margin: 0 }}>
            {STAGES.map((s, i) => (
              <li key={s.t} className={stage === i ? "is-on" : ""}>
                <button type="button" className="chip" aria-pressed={stage === i} onClick={() => setStage(i)}><b style={{ display: "contents" }}>{i + 1}</b> {s.t}</button>
              </li>
            ))}
          </ol>
          <p style={{ margin: "14px 0 4px", fontWeight: 600 }}>{STAGES[stage].d}</p>
          {stage === 0 && <p className="muted">Required: a Guests sheet and an Event sheet. Optional: your tables, planned seats and room layout, which draw your real venue.</p>}
          {stage === 3 && <p className="muted">The exact plain-text email the case requires, plus a clear visual dossier with a reconciliation that must pass before it says “verified”.</p>}
          {stage === 2 && <p className="muted">VIP parties first, then reply time. Whole parties only. Never over capacity. A party that doesn&apos;t fit waits whole while a smaller one behind it can still take the seats that are left.</p>}
          {stage === 1 && <p className="muted">AI reads. It never writes an email, picks a seat or changes a status.</p>}
        </section>
        <Signature loop />
      </div>

      <section className="card" aria-labelledby="try-t">
        <div className="card-h"><h2 id="try-t">Try a reply</h2><p>Runs the real rule code. Reading here is the sandbox stand-in for the AI.</p></div>
        <ul className="chips" aria-label="Sample replies" style={{ marginBottom: 12 }}>
          {SAMPLES.map((s) => (
            <li key={s}><button type="button" className={`chip${s === text ? " is-on" : ""}`} aria-pressed={s === text} onClick={() => setText(s)}>{s.length > 34 ? `${s.slice(0, 32)}…` : s}</button></li>
          ))}
        </ul>
        <div className="flow">
          <div className="flow-step"><span className="flow-n">1</span><p className="flow-t">What the guest said</p><p className="quote">{marked}</p></div>
          <div className="flow-step is-ai"><span className="flow-n">2</span><p className="flow-t">What the AI extracted</p>
            {out.optOut ? <p>Caught by code before the AI is asked: a request to stop contact.</p> : out.label ? (
              <dl className="kv"><dt>Intent</dt><dd>{{ accept: "Attending", decline: "Declining", unsubscribe: "Stop contact", unclear: "Unclear" }[out.label.intent]}</dd>
                {out.label.intent === "accept" && <><dt>Party size</dt><dd>{1 + out.label.plus_ones}</dd><dt>Dietary</dt><dd>{[out.label.guest_dietary, ...out.label.plus_one_dietary].map((d, i) => `${i ? `Guest ${i}` : "Guest"}: ${d.length ? d.map((x) => DIET_META[x]?.label ?? x).join(", ") : "none stated"}`).join(" · ")}</dd></>}</dl>
            ) : null}
            {out.read?.notes.length ? <p className="muted small" style={{ marginTop: 6 }}>{out.read.notes.join(" ")}</p> : null}
          </div>
          <div className="flow-step is-rule"><span className="flow-n">3</span><p className="flow-t">What the rules decided</p>
            <p>{decision ? (decision.opted_out ? "Declined and never emailed again." : decision.status === "ACCEPTED" ? `Accepted as a party of ${1 + decision.plus_ones}. Seats are given out when the window closes.` : decision.status === "CLARIFYING" ? "Unclear: exactly one clarifying email is sent. If the next reply is still unclear, the guest is counted as declined." : "Declined. No more emails.") : "Ignored."}</p>
            <p style={{ marginTop: 6 }}><Badge tone="coral">Deterministic</Badge></p>
          </div>
        </div>
      </section>
    </div>
  );
}
