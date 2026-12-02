"use client";

import { useMemo } from "react";
import { dietPeople, summariseDiet } from "@/lib/dietaryReport";
import type { EventView } from "@/lib/view";
import { CapacityGauge, Donut, type Slice } from "./charts";
import type { FilterKey } from "./Directory";
import { Badge, Metric, TONE_COLOR, clock, kindLabel, plural } from "./ui";
import VenueMap from "./VenueMap";

export type Page = "create" | "command" | "guests" | "venue" | "dietary" | "comms" | "activity" | "final" | "how";

/** The command centre: what is happening, how many are coming, are we over capacity, who needs attention, what happens next. */
export default function Command({
  view,
  go,
  openGuest,
}: {
  view: EventView;
  go: (page: Page, filter?: FilterKey) => void;
  openGuest: (id: string) => void;
}) {
  const m = view.metrics;
  const closed = view.event.closed;
  const people = useMemo(() => {
    const list = view.guests.filter((g) => (closed ? g.status === "ATTENDING" : g.status === "ACCEPTED")).map((g) => ({ guest_id: g.guest_id, name: g.name, seatsOrParty: closed ? g.seats : 1 + g.plus_ones, dietary: g.dietary }));
    return summariseDiet(dietPeople(list));
  }, [view.guests, closed]);

  const slices: Slice[] = closed
    ? [
        { key: "att", label: "Attending", n: m.attendingParties, color: TONE_COLOR.attending, filter: "attending" },
        { key: "wl", label: "Waitlisted", n: m.waitlistedParties, color: TONE_COLOR.waitlisted, filter: "waitlisted" },
        { key: "dec", label: "Declined", n: m.declined, color: TONE_COLOR.declined, filter: "declined" },
        { key: "nr", label: "No reply", n: m.noReply, color: TONE_COLOR.noreply, filter: "noreply" },
      ]
    : [
        { key: "pos", label: "Positive RSVP", n: m.positiveParties, color: TONE_COLOR.positive, filter: "positive" },
        { key: "cl", label: "Clarification required", n: m.clarifying, color: TONE_COLOR.clarifying, filter: "clarifying" },
        { key: "aw", label: "Awaiting reply", n: m.awaiting, color: TONE_COLOR.waiting, filter: "awaiting" },
        { key: "dec", label: "Declined", n: m.declined, color: TONE_COLOR.declined, filter: "declined" },
      ];

  const warn = view.attention.filter((a) => a.tone === "warn");
  const recent = view.messages.slice(0, 5);
  const names = new Map(view.guests.map((g) => [g.guest_id, g.name]));

  return (
    <div className="stack">
      <section className="metrics" aria-label="Executive snapshot">
        <Metric label="Invited guests" value={m.invited} caption={`${m.vipTotal} VIP`} onClick={() => go("guests", "all")} />
        <Metric label="Response rate" value={`${m.responseRate}%`} caption={`${m.responded} of ${m.invited} guests have replied`} onClick={() => go("guests", closed ? "all" : "responded")} />
        <Metric label={closed ? "Final headcount" : "Requested seats"} value={closed ? (m.finalHeadcount ?? 0) : m.requestedSeats} of={view.event.capacity} caption={closed ? `${m.vacantSeats} vacant · ${m.waitlistedSeats} waitlisted` : m.excessDemand > 0 ? `${m.excessDemand} over capacity` : `${m.headroom} seats of headroom`} risk={!closed && m.excessDemand > 0} onClick={() => go(closed ? "final" : "guests", "positive")} />
        <Metric label="Venue capacity" value={view.event.capacity} caption={closed ? "Allocated at close" : "Allocated when the window closes"} onClick={() => go("venue")} />
        <Metric label={closed ? "No reply" : "Awaiting responses"} value={closed ? m.noReply : m.awaiting} caption={closed ? "Not counted" : `${m.clarifying} need clarification`} onClick={() => go("guests", closed ? "noreply" : "awaiting")} />
        <Metric label="Needs attention" value={view.attention.length} caption={warn.length ? `${warn.length} important` : "Nothing urgent"} risk={warn.length > 0} onClick={() => document.getElementById("attention")?.scrollIntoView({ behavior: "smooth", block: "center" })} />
      </section>

      <div className="grid-2">
        <section className="card" id="attention" aria-labelledby="cap-t">
          <div className="card-h"><h2 id="cap-t">Capacity and exceptions</h2><p>Most important first</p></div>
          <CapacityGauge requested={m.requestedSeats} capacity={view.event.capacity} closed={closed} allocated={m.allocatedSeats} />
          <p className="muted small" style={{ margin: "8px 0 12px" }}>
            {closed ? `${m.allocatedSeats} of ${view.event.capacity} seats allocated by the deterministic rules.` : `${m.requestedSeats} seats requested by ${plural(m.positiveParties, "party", "parties")} that said yes. This is intent, not a confirmed seat.`}
          </p>
          {view.attention.length === 0 ? (
            <p className="callout ok">Nothing needs attention right now.</p>
          ) : (
            <ul className="list">
              {view.attention.map((a) => (
                <li key={a.key}>
                  <button type="button" className={`attn attn-${a.tone}`} onClick={() => go(a.key === "capacity" || a.key === "placement" ? "venue" : "guests", (a.filter as FilterKey) ?? "all")}>
                    <span className="attn-i">{a.tone === "warn" ? "!" : "i"}</span>
                    <span><b>{a.title}</b><span className="d">{a.detail}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card" aria-labelledby="dist-t">
          <div className="card-h"><h2 id="dist-t">RSVP distribution</h2><p>{closed ? "Final outcomes" : "Where every guest stands"}</p></div>
          <div className="donut-wrap">
            <Donut slices={slices} total={m.invited} centre="guests" />
            <ul className="legend">
              {slices.map((s) => (
                <li key={s.key}>
                  <button type="button" onClick={() => go("guests", s.filter as FilterKey)}>
                    <span className="lg-d" style={{ background: s.color }} aria-hidden="true" />
                    <span className="lg-l">{s.label}</span>
                    <span className="lg-n">{s.n}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <p className="muted small" style={{ marginTop: 10 }}>Counted by invitation. {closed ? "Waitlisted and attending parties are shown as parties, not seats." : "A positive RSVP is not a confirmed seat until the window closes."}</p>
        </section>
      </div>

      <section className="card" aria-labelledby="ven-t">
        <div className="card-h">
          <h2 id="ven-t">Venue and seating</h2>
          <button type="button" className="link" onClick={() => go("venue")}>Open the full venue view</button>
        </div>
        <VenueMap venue={view.venue} illustrative={view.illustrative} guests={view.guests} closed={closed} plan={view.plan} allocation={view.allocation} compact onOpenGuest={openGuest} />
      </section>

      <div className="grid-2e">
        <section className="card" aria-labelledby="diet-t">
          <div className="card-h"><h2 id="diet-t">Dietary summary{closed ? "" : " (provisional)"}</h2><button type="button" className="link" onClick={() => go("dietary")}>Details</button></div>
          {people.people === 0 ? (
            <p className="muted">No one has said yes yet, so there is nothing to count.</p>
          ) : (
            <>
              <ul className="list">
                {people.byTerm.slice(0, 5).map((t) => (
                  <li key={t.term} style={{ display: "grid", gridTemplateColumns: "8.5em minmax(0,1fr) 2.4em", gap: 10, alignItems: "center" }}>
                    <span>{t.label}</span>
                    <span className="bar"><span style={{ width: `${(t.count / Math.max(1, people.people)) * 100}%`, background: t.group === "allergy" ? "#b3261e" : undefined }} /></span>
                    <b style={{ textAlign: "right" }}>{t.count}</b>
                  </li>
                ))}
              </ul>
              <p className="muted small" style={{ marginTop: 10 }}>{people.noneStated} of {people.people} people have no dietary information in their replies.</p>
            </>
          )}
        </section>

        <section className="card" aria-labelledby="act-t">
          <div className="card-h"><h2 id="act-t">What happens next</h2><button type="button" className="link" onClick={() => go("activity")}>Event activity</button></div>
          {view.nextAction ? <p style={{ fontWeight: 600 }}>{view.nextAction}</p> : <p style={{ fontWeight: 600 }}>{closed ? "The event is closed. The final headcount is ready." : "Waiting for the next check."}</p>}
          <h3 style={{ font: "700 12.5px var(--head)", margin: "14px 0 8px", color: "var(--ink-3)" }}>RECENT ACTIVITY</h3>
          {recent.length === 0 ? (
            <p className="muted">Nothing has been sent or received yet.</p>
          ) : (
            <ul className="list">
              {recent.map((x) => (
                <li key={x.id} style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <span><Badge tone={x.direction === "IN" ? "iris" : "grey"}>{x.direction === "IN" ? "In" : "Out"}</Badge> {kindLabel(x.kind)} {x.direction === "OUT" ? "to" : "from"} {x.guest_id ? names.get(x.guest_id) ?? x.guest_id : "the host"}</span>
                  <span className="muted small">{clock(x.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
