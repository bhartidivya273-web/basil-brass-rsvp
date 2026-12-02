import { describe, it, expect } from "vitest";
import { runSandbox } from "@/lib/sandbox";
import { SAMPLE_CONFIG } from "@/lib/sampleScenario";

const at = (m: number) => runSandbox(SAMPLE_CONFIG, m);
const guest = (s: ReturnType<typeof at>, id: string) => s.guests.find((g) => g.guest_id === id)!;

describe("sandbox: the sample scenario through the real rules", () => {
  it("at minute 0 everyone is invited and nobody has answered", () => {
    const s = at(0);
    expect(s.metrics.invited).toBe(10);
    expect(s.metrics.awaiting).toBe(10);
    expect(s.messages.filter((m) => m.kind === "INVITATION")).toHaveLength(10);
    expect(s.closed).toBe(false);
  });

  it("requests 14 seats against 12, uncapped, before close", () => {
    const s = at(44);
    expect(s.metrics.requestedSeats).toBe(14);
    expect(s.metrics.excessDemand).toBe(2);
    expect(s.metrics.finalHeadcount).toBeNull();
    expect(s.metrics.allocatedSeats).toBe(0);
  });

  it("reminders: two at most, only to guests still silent, never after a reply", () => {
    const s = at(44);
    for (const g of s.guests) {
      const rem = s.messages.filter((m) => m.guest_id === g.guest_id && m.kind === "REMINDER");
      expect(rem.length).toBeLessThanOrEqual(2);
      const reply = s.messages.find((m) => m.guest_id === g.guest_id && m.kind === "REPLY");
      if (reply) expect(rem.every((m) => m.at_min < reply.at_min)).toBe(true);
    }
    expect(guest(s, "G004").reminders_sent).toBe(2); // the silent VIP
    expect(guest(s, "G001").reminders_sent).toBe(0); // replied at 5
    expect(guest(s, "G006").reminders_sent).toBe(0); // clarifying
  });

  it("an unclear reply gets exactly one clarification, then is declined", () => {
    const mid = at(20);
    expect(guest(mid, "G006").status).toBe("CLARIFYING");
    expect(mid.messages.filter((m) => m.guest_id === "G006" && m.kind === "CLARIFICATION")).toHaveLength(1);
    const later = at(44);
    expect(guest(later, "G006").status).toBe("DECLINED");
    expect(later.messages.filter((m) => m.guest_id === "G006" && m.kind === "CLARIFICATION")).toHaveLength(1);
  });

  it("an opt-out is declined and silenced", () => {
    const s = at(44);
    expect(guest(s, "G009").status).toBe("DECLINED");
    expect(guest(s, "G009").opted_out).toBe(true);
    expect(s.messages.filter((m) => m.guest_id === "G009" && m.direction === "OUT" && m.kind !== "INVITATION" && m.at_min > 15)).toEqual([]);
  });

  it("at close: 12 allocated, one waitlisted party of 2, one silent VIP escalated", () => {
    const s = at(45);
    expect(s.closed).toBe(true);
    expect(s.metrics.finalHeadcount).toBe(12);
    expect(s.metrics.vacantSeats).toBe(0);
    expect(s.metrics.requestedSeats).toBe(14);
    expect(s.metrics.waitlistedParties).toBe(1);
    expect(s.metrics.waitlistedSeats).toBe(2);
    expect(guest(s, "G010").status).toBe("WAITLISTED");
    expect(guest(s, "G004").status).toBe("NO_REPLY");
    expect(s.escalations.map((e) => e.guest_id)).toEqual(["G004"]);
    expect(s.reconciliation.every((c) => c.ok)).toBe(true);
  });

  it("VIP parties are allocated first, then by reply order", () => {
    const s = at(45);
    expect(s.allocation.map((a) => a.guest_id)).toEqual(["G001", "G007", "G002", "G008", "G003", "G010"]);
    expect(s.allocation.map((a) => a.outcome)).toEqual(["attending", "attending", "attending", "attending", "attending", "waitlisted"]);
    expect(s.allocation.at(-1)?.seats_before).toBe(12);
  });

  it("a late reply after close is ignored and explained", () => {
    const s = at(60);
    const late = guest(s, "G005").replies.at(-1)!;
    expect(late.ignored).toBe("late");
    expect(guest(s, "G005").status).toBe("DECLINED");
    expect(s.messages.some((m) => m.kind === "LATE" && m.guest_id === "G005")).toBe(true);
    expect(s.metrics.finalHeadcount).toBe(12);
  });

  it("the host email keeps the exact case format, in file order, once", () => {
    const s = at(60);
    expect(s.hostEmail!.subject).toBe("[EV-10] Final headcount");
    const lines = s.hostEmail!.body.split("\n");
    expect(lines.slice(0, 10)).toEqual([
      "G001 | ATTENDING | 2",
      "G002 | ATTENDING | 1",
      "G003 | ATTENDING | 2",
      "G004 | NO_REPLY | 0",
      "G005 | DECLINED | 0",
      "G006 | DECLINED | 0",
      "G007 | ATTENDING | 3",
      "G008 | ATTENDING | 4",
      "G009 | DECLINED | 0",
      "G010 | WAITLISTED | 0",
    ]);
    expect(s.hostEmail!.body).toContain("Total headcount (including plus-ones): 12");
    expect(s.messages.filter((m) => m.kind === "FINAL_HEADCOUNT")).toHaveLength(1);
  });

  it("dietary needs are per seat, and waitlisted people are not counted", () => {
    const s = at(60);
    expect(guest(s, "G001").dietary).toEqual({ guest: ["vegetarian"], plus_ones: [["vegan"]] });
    expect(s.hostEmail!.body).toMatch(/vegetarian: 3/); // G001, and two from G007
    expect(s.hostEmail!.body).toMatch(/vegan: 1/);
    expect(s.hostEmail!.body).toMatch(/jain: 1/);
    expect(s.hostEmail!.body).toMatch(/nut-allergy: 1/);
  });

  it("is deterministic", () => {
    expect(JSON.stringify(at(45))).toBe(JSON.stringify(at(45)));
  });

  it("never invents an email or contacts the caterer", () => {
    const s = at(60);
    expect(JSON.stringify(s.messages)).not.toMatch(/caterer/i);
    expect(s.messages.every((m) => m.direction === "IN" || m.state === "simulated")).toBe(true);
  });
});
