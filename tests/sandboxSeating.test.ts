import { describe, it, expect } from "vitest";
import { runSandbox } from "@/lib/sandbox";
import { SAMPLE_CONFIG } from "@/lib/sampleScenario";
import { placeParties } from "@/lib/seating";

describe("sample scenario: attendance (layer 1) then seating (layer 2)", () => {
  const s = runSandbox(SAMPLE_CONFIG, 45);
  const parties = s.allocation
    .filter((a) => a.outcome === "attending")
    .map((a) => ({ guest_id: a.guest_id, name: a.name, vip: a.vip, size: a.size, preferred_table_id: s.guests.find((g) => g.guest_id === a.guest_id)!.preferred_table_id ?? null }));
  const plan = placeParties(parties, SAMPLE_CONFIG.venue!);

  it("seats all 12 attending people on 12 chairs with no exception, and never splits a party", () => {
    expect(plan.placements).toHaveLength(12);
    expect(plan.exceptions).toEqual([]);
    for (const p of parties) {
      const tables = new Set(plan.placements.filter((x) => x.guest_id === p.guest_id).map((x) => x.table_id));
      expect(tables.size).toBe(1);
    }
    expect(plan.tables.every((t) => t.occupied <= t.capacity)).toBe(true);
  });

  it("the waitlisted party and non-attending guests hold no chair", () => {
    const seated = new Set(plan.placements.map((p) => p.guest_id));
    expect(seated.has("G010")).toBe(false);
    expect(seated.has("G004")).toBe(false);
  });
});
