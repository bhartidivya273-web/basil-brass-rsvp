import { describe, it, expect } from "vitest";
import { computeMetrics, reconcile, type MetricGuest } from "@/lib/metrics";

const g = (guest_id: string, status: string, o: Partial<MetricGuest> = {}): MetricGuest => ({ guest_id, status, vip: false, plus_ones: 0, seats: 0, ...o });

describe("computeMetrics", () => {
  const live = [
    g("G1", "ACCEPTED", { plus_ones: 1, vip: true }),
    g("G2", "ACCEPTED", { plus_ones: 3 }),
    g("G3", "ACCEPTED", { plus_ones: 1 }),
    g("G4", "INVITED", { vip: true }),
    g("G5", "DECLINED", { opted_out: true }),
    g("G6", "CLARIFYING"),
  ];

  it("live: requested seats are never capped by capacity, and excess demand is explicit", () => {
    const m = computeMetrics(live, 6, false);
    expect(m.requestedSeats).toBe(2 + 4 + 2);
    expect(m.excessDemand).toBe(2);
    expect(m.headroom).toBe(0);
    expect(m.finalHeadcount).toBeNull();
    expect(m.allocatedSeats).toBe(0);
  });

  it("live: counts invited, responded, awaiting, clarifying, opt-outs and VIPs", () => {
    const m = computeMetrics(live, 20, false);
    expect(m).toMatchObject({ invited: 6, responded: 5, responseRate: 83, awaiting: 1, clarifying: 1, optedOut: 1, positiveParties: 3, vipTotal: 2, vipAwaiting: 1, headroom: 12 });
  });

  it("closed: final headcount equals allocated seats; vacant seats; waitlist demand", () => {
    const closed = [
      g("G1", "ATTENDING", { seats: 2, plus_ones: 1, vip: true }),
      g("G2", "ATTENDING", { seats: 1 }),
      g("G3", "WAITLISTED", { plus_ones: 1 }),
      g("G4", "NO_REPLY", { vip: true }),
      g("G5", "DECLINED"),
    ];
    const m = computeMetrics(closed, 5, true);
    expect(m.finalHeadcount).toBe(3);
    expect(m.vacantSeats).toBe(2);
    expect(m.attendingParties).toBe(2);
    expect(m.primaryAttendees).toBe(2);
    expect(m.accompanyingGuests).toBe(1);
    expect(m.waitlistedParties).toBe(1);
    expect(m.waitlistedSeats).toBe(2);
    expect(m.requestedSeats).toBe(2 + 1 + 2);
    expect(m.vipNoReply).toBe(1);
  });
});

describe("reconcile", () => {
  it("passes a consistent closed event and fails each broken one", () => {
    const ok = [g("G1", "ATTENDING", { seats: 2, plus_ones: 1 }), g("G2", "WAITLISTED", { plus_ones: 1 }), g("G3", "DECLINED")];
    expect(reconcile(ok, 3).every((c) => c.ok)).toBe(true);
    expect(reconcile([g("G1", "ATTENDING", { seats: 4, plus_ones: 3 })], 3).find((c) => c.key === "capacity")?.ok).toBe(false);
    expect(reconcile([g("G1", "ATTENDING", { seats: 3, plus_ones: 1 })], 5).find((c) => c.key === "headcount-sum")?.ok).toBe(false);
    expect(reconcile([g("G1", "ACCEPTED")], 5).find((c) => c.key === "accounted")?.ok).toBe(false);
    expect(reconcile([g("G1", "WAITLISTED", { seats: 2 })], 5).find((c) => c.key === "waitlist-zero")?.ok).toBe(false);
    expect(reconcile(ok, 3, { tableLoad: [{ table_id: "T1", capacity: 2, occupied: 3 }] }).find((c) => c.key === "tables")?.ok).toBe(false);
  });
});
