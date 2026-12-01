import { describe, it, expect } from "vitest";
import { hostSummary, type BoardGuest } from "@/lib/hostSummary";

const g = (guest_id: string, status: string, o: Partial<BoardGuest> = {}): BoardGuest => ({
  guest_id,
  status,
  vip: false,
  seats: 0,
  plus_ones: 0,
  dietary: { guest: [], plus_ones: [] },
  ...o,
});
const diet = (s: ReturnType<typeof hostSummary>) => Object.fromEntries(s.dietary.map((d) => [d.term, d.count]));

describe("hostSummary", () => {
  it("live: counts every state and tallies accepted parties' seats and diets so far", () => {
    const s = hostSummary("RUNNING", 10, [
      g("G1", "ACCEPTED", { plus_ones: 1, dietary: { guest: ["vegan"], plus_ones: [[]] } }),
      g("G2", "ACCEPTED", { dietary: { guest: ["jain"], plus_ones: [] } }),
      g("G3", "DECLINED"),
      g("G4", "CLARIFYING"),
      g("G5", "INVITED"),
      g("G6", "INVITED"),
    ]);
    expect(s.phase).toBe("live");
    expect(s.counts).toEqual({ accepted: 2, declined: 1, clarifying: 1, waiting: 2, waitlisted: 0, no_reply: 0 });
    expect(s.seats).toBe(3);
    expect(diet(s)).toMatchObject({ vegan: 1, jain: 1, none: 1, vegetarian: 0 });
    expect(s.dietary.map((d) => d.term)[0]).toBe("vegetarian");
    expect(s.dietary.at(-1)!.term).toBe("none");
  });

  it("final: only allocated seats count, matching the Final headcount", () => {
    const s = hostSummary("CLOSED", 3, [
      g("G1", "ATTENDING", { seats: 2, plus_ones: 1, dietary: { guest: ["vegetarian"], plus_ones: [[]] } }),
      g("G2", "WAITLISTED", { plus_ones: 3, dietary: { guest: ["halal"], plus_ones: [] } }),
      g("G3", "NO_REPLY", { vip: true }),
      g("G4", "DECLINED"),
    ]);
    expect(s.phase).toBe("final");
    expect(s.counts).toEqual({ accepted: 1, declined: 1, clarifying: 0, waiting: 0, waitlisted: 1, no_reply: 1 });
    expect(s.seats).toBe(2);
    expect(diet(s)).toMatchObject({ vegetarian: 1, none: 1, halal: 0 });
  });

  it("empty event", () => {
    const s = hostSummary("RUNNING", 5, []);
    expect(s.seats).toBe(0);
    expect(s.dietary.every((d) => d.count === 0)).toBe(true);
  });
});
