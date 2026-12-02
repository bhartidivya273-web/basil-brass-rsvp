import { describe, it, expect } from "vitest";
import { liveToView } from "@/lib/view";
import type { ControlSnapshot } from "@/lib/controlRoom";

const g = (guest_id: string, o: Record<string, unknown> = {}) => ({
  guest_id, name: `Guest ${guest_id}`, vip: false, status: "INVITED", plus_ones: 0, seats: 0,
  dietary: { guest: [], plus_ones: [] }, invited_at: "2026-12-02T09:00:00.000Z", reminders_sent: 0, clarifications_sent: 0,
  last_email_at: null, replied_at: null, opted_out: false, escalated: false, preferred_table_id: null, group_label: null, ...o,
});

const snap = (status: string, guests: ReturnType<typeof g>[], final = false): ControlSnapshot => ({
  event: { event_id: "EV-9", name: "Live Dinner", status, capacity: 4, t0: "2026-12-02T09:00:00.000Z", window_closes_at: "2026-12-02T09:45:00.000Z", final_sent: final, reminder_gap_minutes: 15, rsvp_window_minutes: 45, details: null },
  guests,
  messages: [],
});

describe("a live event read through the same view as the sandbox", () => {
  it("open: requested seats are uncapped and excess demand is explicit (the 12-of-12 vs 14 bug)", () => {
    const v = liveToView(snap("RUNNING", [g("G1", { status: "ACCEPTED", plus_ones: 2 }), g("G2", { status: "ACCEPTED", plus_ones: 2 }), g("G3")]), new Date("2026-12-02T09:20:00Z"))!;
    expect(v.metrics.requestedSeats).toBe(6);
    expect(v.metrics.excessDemand).toBe(2);
    expect(v.metrics.finalHeadcount).toBeNull();
    expect(v.illustrative).toBe(true);
    expect(v.attention.map((a) => a.key)).toContain("capacity");
    expect(v.messages).toEqual([]);
    expect(v.guests.every((x) => !("replies" in x) || x.replies === undefined)).toBe(true);
  });

  it("closed: the host email is built from final statuses in file order and the numbers reconcile", () => {
    const v = liveToView(snap("CLOSED", [g("G1", { status: "ATTENDING", seats: 3, plus_ones: 2, replied_at: "2026-12-02T09:05:00.000Z" }), g("G2", { status: "WAITLISTED", plus_ones: 1, replied_at: "2026-12-02T09:06:00.000Z" }), g("G3", { status: "NO_REPLY" })], true), new Date("2026-12-02T10:00:00Z"))!;
    expect(v.metrics.finalHeadcount).toBe(3);
    expect(v.metrics.vacantSeats).toBe(1);
    expect(v.hostEmail?.body.split("\n").slice(0, 3)).toEqual(["G1 | ATTENDING | 3", "G2 | WAITLISTED | 0", "G3 | NO_REPLY | 0"]);
    expect(v.reconciliation.every((c) => c.ok)).toBe(true);
    expect(v.plan?.placements).toHaveLength(3);
  });
});
