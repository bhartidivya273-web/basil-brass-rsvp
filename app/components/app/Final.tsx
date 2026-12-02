"use client";

import { useMemo, useState } from "react";
import { computeClose } from "@/lib/close";
import { dietPeople, summariseDiet, DIET_META } from "@/lib/dietaryReport";
import type { GuestStatus } from "@/lib/decide";
import { reconcile } from "@/lib/metrics";
import type { EventView, ViewGuest } from "@/lib/view";
import { allocationFromGuests, placeAttending } from "@/lib/view";
import { explainStatus } from "./Directory";
import { Badge, I, CountUp, StatusBadge, Words, dayTime, plural } from "./ui";
import VenueMap from "./VenueMap";

/** The final headcount as a business deliverable. Before close it is a clearly labelled projection from the same rules. */
export default function Final({ view, openGuest }: { view: EventView; openGuest: (id: string) => void }) {
  const [tab, setTab] = useState<"dossier" | "email">("dossier");
  const [q, setQ] = useState("");
  const closed = view.event.closed;

  // Before close: project the outcome with the real close rules. Never presented as final.
  const proj = useMemo(() => {
    if (closed) return null;
    const close = computeClose(
      view.guests.map((g, i) => ({ pk: i, vip: g.vip, status: g.status as GuestStatus, plus_ones: g.plus_ones, replied_at: g.replied_at ? new Date(g.replied_at) : null, position: i })),
      view.event.capacity,
    );
    const guests: ViewGuest[] = view.guests.map((g, i) => ({ ...g, status: close.outcomes[i].status, seats: close.outcomes[i].seats, escalated: close.outcomes[i].escalate }));
    const allocation = allocationFromGuests(guests, view.event.capacity);
    return { guests, allocation, plan: placeAttending(guests, allocation, view.venue) };
  }, [closed, view]);

  const guests = proj?.guests ?? view.guests;
  const allocation = proj?.allocation ?? view.allocation;
  const plan = proj?.plan ?? view.plan;
  const cap = view.event.capacity;
  const attending = guests.filter((g) => g.status === "ATTENDING");
  const total = attending.reduce((s, g) => s + g.seats, 0);
  const waitlisted = guests.filter((g) => g.status === "WAITLISTED");
  const wlSeats = waitlisted.reduce((s, g) => s + 1 + g.plus_ones, 0);
  const declined = guests.filter((g) => g.status === "DECLINED");
  const noReply = guests.filter((g) => g.status === "NO_REPLY");
  const optouts = guests.filter((g) => g.opted_out);
  const vips = guests.filter((g) => g.vip);
  const recon = reconcile(guests, cap, { tableLoad: plan?.tables.map((t) => ({ table_id: t.table_id, capacity: t.capacity, occupied: t.occupied })) });
  const placementOk = (plan?.exceptions.length ?? 0) === 0;
  const allOk = recon.every((c) => c.ok) && placementOk;
  const diet = summariseDiet(dietPeople(attending.map((g) => ({ guest_id: g.guest_id, name: g.name, seatsOrParty: g.seats, dietary: g.dietary }))));
  const generated = view.messages.find((m) => m.kind === "FINAL_HEADCOUNT")?.at ?? (closed ? view.event.closes_at : null);
  const needle = q.trim().toLowerCase();
  const rows = guests.filter((g) => !needle || g.name.toLowerCase().includes(needle) || g.guest_id.toLowerCase().includes(needle));
  const seatsOf = (id: string) => plan?.placements.filter((p) => p.guest_id === id).map((p) => `${p.table_id}·${p.seat_number}`).join(", ") || "–";
  const projected = !closed;

  return (
    <div className="stack">
      <div className="no-print" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 10 }}>
        <div className="seg" role="tablist" aria-label="Report view">
          <button type="button" role="tab" aria-selected={tab === "dossier"} className={tab === "dossier" ? "is-on" : ""} onClick={() => setTab("dossier")}>Event dossier</button>
          <button type="button" role="tab" aria-selected={tab === "email"} className={tab === "email" ? "is-on" : ""} onClick={() => setTab("email")}>Email preview</button>
        </div>
        {tab === "dossier" && <button type="button" className="btn btn-quiet btn-sm" onClick={() => window.print()}>{I.print} Print or save as PDF</button>}
      </div>

      {!projected && (
        <ol className="steps no-print" aria-label="How this report was produced">
          {[
            ["RSVP closed", view.milestones.find((m) => m.key === "closed")?.state === "done"],
            ["Allocation completed", view.milestones.find((m) => m.key === "allocated")?.state === "done"],
            ["Reconciliation passed", allOk],
            ["Report generated", view.milestones.find((m) => m.key === "report")?.state === "done"],
            [view.mode === "sandbox" ? "Host notified (simulated)" : "Host notified", view.milestones.find((m) => m.key === "host")?.state === "done"],
          ].map(([l, ok], i) => (
            <li key={String(l)} className={ok ? "is-done" : ""} style={{ animation: "rise 0.4s var(--ease) both", animationDelay: `${i * 140}ms` }}>
              <b>{ok ? "✓" : "–"}</b>
              {l as string}
            </li>
          ))}
        </ol>
      )}
      {projected && <p className="callout warn"><b>Provisional preview.</b> The window is still open. This shows what the allocation rules would produce from today&apos;s replies. Nothing is final, and no report has been sent.</p>}

      {tab === "email" ? (
        <section className="card">
          <div className="card-h"><h2>Host email</h2>{closed ? <Badge tone={view.mode === "sandbox" ? "iris" : view.event.finalSent ? "ok" : "warn"}>{view.mode === "sandbox" ? "Simulated: not sent" : view.event.finalSent ? "Sent" : "Ready to send"}</Badge> : <Badge tone="warn">Provisional</Badge>}</div>
          <p className="muted small" style={{ marginBottom: 10 }}>The operational email the case requires: plain text, one line per guest in file order, then the total and the dietary counts. It goes to the host only.</p>
          <p style={{ marginBottom: 8 }}><span className="muted">Subject</span> <b>{view.hostEmail?.subject ?? `[${view.event.event_id}] Final headcount`}</b></p>
          <pre className="pre" tabIndex={0} aria-label="Final headcount email text">{view.hostEmail?.body ?? projectedBody(guests, view.event.event_id)}</pre>
          {view.escalations.length > 0 && (
            <>
              <h3 style={{ font: "700 14px var(--head)", margin: "16px 0 6px" }}>Separate VIP escalation emails</h3>
              <ul className="list">{view.escalations.map((e) => <li key={e.guest_id}><b>{e.subject}</b> <span className="muted small">to the host · {guests.find((g) => g.guest_id === e.guest_id)?.name}</span></li>)}</ul>
            </>
          )}
        </section>
      ) : (
        <article className="dossier" aria-label="Final headcount dossier">
          <div className="dos-sec">
            <p className="dos-eyebrow">Basil &amp; Brass Events · {projected ? "Provisional report" : "Final report"}</p>
            <h2 className="dos-title"><Words text={projected ? "Your event, as it stands." : "Your event, accounted for."} /></h2>
            <p className="muted" style={{ marginTop: 10 }}>
              {view.event.name} · {view.event.event_id}{view.event.venue_name ? ` · ${view.event.venue_name}` : ""}{view.event.event_start_local ? ` · ${view.event.event_start_local}` : ""}
              <br />
              {generated ? `Report generated ${dayTime(generated)}${view.mode === "sandbox" ? " (sample data)" : ""}` : "Not generated yet"}
            </p>
          </div>

          <div className="dos-sec dos-hero">
            <div>
              <p className="dos-eyebrow">{projected ? "Projected headcount" : "Final headcount"}</p>
              <div className="dos-n"><CountUp value={total} /></div>
            </div>
            <div className="dos-stats">
              <div><b>{cap}</b><span>Venue capacity</span></div>
              <div><b>{cap ? Math.round((total / cap) * 100) : 0}%</b><span>Utilisation</span></div>
              <div><b>{cap - total}</b><span>Vacant seats</span></div>
              <div><b>{attending.length}</b><span>Primary attendees</span></div>
              <div><b>{total - attending.length}</b><span>Accompanying guests</span></div>
              <div><b>{attending.length}</b><span>Attending parties</span></div>
            </div>
          </div>

          <div className="dos-sec">
            <p className="dos-eyebrow">Guest outcomes</p>
            <div className="tbl-wrap">
              <table className="tbl"><tbody>
                {[
                  ["Attending", `${plural(attending.length, "party", "parties")} · ${plural(total, "seat")}`, "ok"],
                  ["Declined", `${plural(declined.length, "guest")}${optouts.length ? ` (${optouts.length} opted out)` : ""}`, "bad"],
                  ["Waitlisted", `${plural(waitlisted.length, "party", "parties")} · ${plural(wlSeats, "seat")} requested`, "warn"],
                  ["No reply", `${plural(noReply.length, "guest")}`, "grey"],
                ].map(([l, v, t]) => <tr key={l} style={{ cursor: "default" }}><td><Badge tone={t as "ok"}>{l}</Badge></td><td>{v}</td></tr>)}
                <tr style={{ cursor: "default" }}><td><b>Total invited</b></td><td><b>{guests.length}</b> = {attending.length} + {declined.length} + {waitlisted.length} + {noReply.length}{guests.length === attending.length + declined.length + waitlisted.length + noReply.length ? "" : " (some guests are still undecided)"}</td></tr>
              </tbody></table>
            </div>
          </div>

          <div className="dos-sec">
            <p className="dos-eyebrow">Final venue arrangement</p>
            <VenueMap venue={view.venue} illustrative={view.illustrative} guests={guests} closed plan={plan} allocation={allocation} compact onOpenGuest={openGuest} />
          </div>

          <div className="dos-sec">
            <p className="dos-eyebrow">Dietary summary · attending guests only</p>
            {diet.byTerm.length === 0 ? <p className="muted">No dietary requirements were stated.</p> : (
              <div className="chips">{diet.byTerm.map((t) => <Badge key={t.term} tone={t.group === "allergy" ? "bad" : "iris"}>{t.label} · {t.count}</Badge>)}</div>
            )}
            <p className="muted small" style={{ marginTop: 10 }}>{diet.noneStated} of {diet.people} people have no dietary information in their replies; that is “none stated”, not confirmed “no requirement”.{diet.overlaps ? " Some people have more than one requirement, so the counts add up to more than the people with a requirement." : ""}</p>
          </div>

          <div className="dos-sec">
            <p className="dos-eyebrow">VIPs</p>
            <ul className="list">
              {vips.map((g) => (
                <li key={g.guest_id} style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <span><b>{g.name}</b> <span className="muted">{g.guest_id}</span></span>
                  <span style={{ display: "flex", gap: 8 }}><StatusBadge status={g.status} opted={g.opted_out} closed={closed} />{g.status === "NO_REPLY" && <Badge tone="coral">{closed ? "Escalated to the host" : "Would be escalated at close"}</Badge>}</span>
                </li>
              ))}
              {vips.length === 0 && <li className="muted">No VIPs in this event.</li>}
            </ul>
          </div>

          <div className="dos-sec">
            <p className="dos-eyebrow">Reconciliation</p>
            <ul className="recon">
              {[...recon, { key: "placement", label: "Every attending party is seated together", ok: placementOk, detail: placementOk ? "No placement exceptions." : `${plan?.exceptions.length} exception(s).` }].map((c) => (
                <li key={c.key}><Badge tone={projected ? "warn" : c.ok ? "ok" : "bad"}>{projected ? "Projected" : c.ok ? "Passed" : "Failed"}</Badge><span><b>{c.label}</b><br /><span className="muted small">{c.detail}</span></span></li>
              ))}
            </ul>
            <p style={{ marginTop: 12 }}>{projected ? <Badge tone="warn">Not final: the window is still open</Badge> : allOk ? <Badge tone="ok">Verified: every check passed</Badge> : <Badge tone="bad">Not verified: a check failed</Badge>}</p>
          </div>

          <div className="dos-sec">
            <p className="dos-eyebrow">Guest-level reconciliation</p>
            <input className="input no-print" style={{ maxWidth: 260, marginBottom: 10 }} placeholder="Search name or ID" aria-label="Search the reconciliation" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Guest</th><th>Outcome</th><th>Seats</th><th>Seat</th><th>Why</th></tr></thead>
                <tbody>
                  {rows.map((g) => (
                    <tr key={g.guest_id} onClick={() => openGuest(g.guest_id)}>
                      <td><div className="who"><b>{g.name}</b><span>{g.guest_id}{g.vip ? " · VIP" : ""}</span></div></td>
                      <td><StatusBadge status={g.status} opted={g.opted_out} closed /></td>
                      <td className="num">{g.status === "ATTENDING" ? g.seats : 0}</td>
                      <td className="muted">{seatsOf(g.guest_id)}</td>
                      <td className="muted small" style={{ maxWidth: 360 }}>{explainStatus(g, view)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="dos-sec">
            <p className="dos-eyebrow">Host communication</p>
            <dl className="kv" style={{ gridTemplateColumns: "12em minmax(0,1fr)" }}>
              <dt>Final headcount email</dt><dd>{closed ? (view.mode === "sandbox" ? "Simulated in sample mode. Nothing was sent." : view.event.finalSent ? `Sent to the host${generated ? ` at ${dayTime(generated)}` : ""}` : "Closing: it is sent on the next check") : "Not sent: the window is still open"}</dd>
              <dt>VIP escalations</dt><dd>{closed ? (view.escalations.length ? view.escalations.map((e) => e.guest_id).join(", ") + (view.mode === "sandbox" ? " (simulated)" : "") : "None needed") : "Sent at close for any VIP with no reply"}</dd>
              <dt>Recipient</dt><dd>The host only. The caterer is never contacted.</dd>
            </dl>
          </div>
        </article>
      )}
      <span className="sr-only">{DIET_META.vegan.label}</span>
    </div>
  );
}

function projectedBody(guests: ViewGuest[], _id: string): string {
  void _id;
  return [...guests.map((g) => `${g.guest_id} | ${g.status} | ${g.seats}`), "", "(Provisional: the exact email is produced when the window closes.)"].join("\n");
}
