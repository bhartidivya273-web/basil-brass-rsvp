"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { EventView } from "@/lib/view";
import { Badge, I, Typed, plural } from "./ui";
import VenueMap from "./VenueMap";

/**
 * Venue and seating. After close this can replay the allocation: it only DRAWS decisions the
 * deterministic rules already made (VIP parties first, then reply order, parties that don't fit go
 * to the waitlist). It never decides anything itself.
 */
export default function Venue({ view, openGuest }: { view: EventView; openGuest: (id: string) => void }) {
  const closed = view.event.closed;
  const steps = view.allocation;
  const [k, setK] = useState<number | null>(null); // null = show everything
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  const autoPlayed = useRef(false);
  useEffect(() => {
    stop();
    setK(null);
    if (!closed) autoPlayed.current = false;
    // Seat the guests in automatically the first time the closed plan is shown: no click needed.
    if (closed && steps.length > 0 && !autoPlayed.current && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      autoPlayed.current = true;
      const id = setTimeout(replay, 450);
      return () => clearTimeout(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closed, steps.length]);

  function replay() {
    stop();
    setK(0);
    let n = 0;
    timer.current = setInterval(() => {
      n++;
      setK(n);
      if (n >= steps.length) {
        stop();
        setTimeout(() => setK(null), 1400);
      }
    }, 700);
  }
  function skip() {
    stop();
    setK(null);
  }

  const reveal = useMemo(() => (k === null ? null : new Set(steps.slice(0, k).filter((s) => s.outcome === "attending").map((s) => s.guest_id))), [k, steps]);
  const now = k !== null && k > 0 ? steps[k - 1] : null;
  const m = view.metrics;

  return (
    <div className="stack">
      <div className="card" style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <b style={{ font: "700 15px var(--head)" }}>{view.venue.name ?? view.event.venue_name ?? "Venue"}</b>
          <p className="muted small">
            {closed ? `${m.allocatedSeats} of ${view.event.capacity} seats confirmed · ${m.vacantSeats} vacant · ${plural(m.waitlistedParties, "party", "parties")} waitlisted` : `${m.requestedSeats} seats requested for ${view.event.capacity}${m.excessDemand ? ` · ${m.excessDemand} over capacity` : ""}. Seats are confirmed only when the window closes.`}
          </p>
        </div>
        {closed && steps.length > 0 && (
          <div style={{ display: "flex", gap: 8 }}>
            {k === null ? (
              <button type="button" className="btn btn-quiet btn-sm" onClick={replay}>{I.play} Replay allocation</button>
            ) : (
              <button type="button" className="btn btn-quiet btn-sm" onClick={skip}>Skip</button>
            )}
          </div>
        )}
      </div>

      {k !== null && (
        <p className="callout" role="status" aria-live="polite">
          <Typed text={k === 0 ? "Allocation starts with the VIP parties, then follows reply order." : now ? `${now.vip ? "VIP party" : "Party"} ${now.name} (${plural(now.size, "seat")}) → ${now.outcome === "attending" ? `seated. ${now.seats_after} of ${view.event.capacity} seats used.` : `does not fit (${view.event.capacity - now.seats_before} left). Moved to the waitlist.`}` : ""} />
        </p>
      )}

      <VenueMap venue={view.venue} illustrative={view.illustrative} guests={view.guests} closed={closed} plan={view.plan} allocation={view.allocation} reveal={reveal} onOpenGuest={openGuest} />
      {view.illustrative && <p className="callout warn">No venue layout was supplied, so this is an illustrative capacity map generated from the venue capacity. It is not the actual floor plan. Upload the venue template to see your real room.</p>}
      {!view.illustrative && <p className="muted small">Planned seats are the host&apos;s preferences, not reservations. Attendance is decided by the case&apos;s allocation rules first; the plan only places the people who are attending. <Badge tone="grey">{view.venue.tables.length} tables</Badge></p>}
    </div>
  );
}
