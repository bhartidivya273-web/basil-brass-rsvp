import { describe, it, expect } from "vitest";
import { generateIllustrativeVenue, placeParties, type SeatingParty, type SeatingPlan } from "@/lib/seating";
import type { PlannedSeat, Venue, VenueTable } from "@/lib/venue";

const table = (id: string, capacity: number, shape: VenueTable["shape"] = "round"): VenueTable => ({
  table_id: id,
  table_label: `Table ${id}`,
  shape,
  capacity,
  center_x_m: 0,
  center_y_m: 0,
  width_m: 1.8,
  depth_m: 1.8,
  rotation_deg: 0,
});

const venueOf = (tables: VenueTable[], seats: PlannedSeat[] = []): Venue => ({
  name: "Test",
  room: null,
  tables,
  seats,
  elements: [],
});

const seat = (table_id: string, n: number, guest: string | null, member: number | null = guest ? 0 : null): PlannedSeat => ({
  seat_id: `${table_id}-S${String(n).padStart(2, "0")}`,
  table_id,
  seat_number: n,
  planned_guest_id: guest,
  party_member_index: member,
});

const party = (guest_id: string, size: number, preferred_table_id: string | null = null, vip = false): SeatingParty => ({
  guest_id,
  name: `Guest ${guest_id}`,
  vip,
  size,
  preferred_table_id,
});

/** Invariants every plan must satisfy. */
function checkPlan(plan: SeatingPlan, parties: SeatingParty[], venue: Venue) {
  const totalCap = venue.tables.reduce((a, t) => a + t.capacity, 0);
  expect(plan.placements.length).toBeLessThanOrEqual(totalCap);
  expect(plan.chairs.length).toBe(totalCap);
  expect(new Set(plan.chairs.map((c) => c.seat_id)).size).toBe(plan.chairs.length);
  for (const t of plan.tables) {
    expect(t.occupied + t.vacant).toBe(t.capacity);
    expect(plan.placements.filter((p) => p.table_id === t.table_id).length).toBe(t.occupied);
    expect(t.occupied).toBeLessThanOrEqual(t.capacity);
  }
  // seat used at most once
  expect(new Set(plan.placements.map((p) => p.seat_id)).size).toBe(plan.placements.length);
  for (const p of parties) {
    const mine = plan.placements.filter((x) => x.guest_id === p.guest_id);
    const exc = plan.exceptions.filter((x) => x.guest_id === p.guest_id);
    if (mine.length > 0) {
      expect(exc).toHaveLength(0);
      expect(mine).toHaveLength(p.size); // whole party
      expect(new Set(mine.map((m) => m.table_id)).size).toBe(1); // never split
      expect(mine.map((m) => m.member_index)).toEqual(Array.from({ length: p.size }, (_, i) => i));
    } else {
      expect(exc).toHaveLength(1);
    }
  }
  // chairs agree with placements
  for (const c of plan.chairs) {
    const pl = plan.placements.find((x) => x.seat_id === c.seat_id);
    expect(c.guest_id).toBe(pl ? pl.guest_id : null);
    expect(c.member_index).toBe(pl ? pl.member_index : null);
  }
}

describe("placeParties", () => {
  it("respects planned seats exactly", () => {
    const v = venueOf([table("T1", 6), table("T2", 6)], [seat("T2", 4, "G1", 0), seat("T2", 5, "G1", 1)]);
    const parties = [party("G1", 2), party("G2", 3)];
    const plan = placeParties(parties, v);
    checkPlan(plan, parties, v);
    const g1 = plan.placements.filter((p) => p.guest_id === "G1");
    expect(g1.map((p) => [p.table_id, p.seat_number, p.source])).toEqual([
      ["T2", 4, "planned"],
      ["T2", 5, "planned"],
    ]);
    expect(plan.exceptions).toEqual([]);
  });

  it("respects the host-preferred table", () => {
    const v = venueOf([table("T1", 6), table("T2", 6)]);
    const parties = [party("G1", 2, "T2"), party("G2", 2, "T2"), party("G3", 2, "T1")];
    const plan = placeParties(parties, v);
    checkPlan(plan, parties, v);
    const tableOf = (g: string) => plan.placements.find((p) => p.guest_id === g)!.table_id;
    expect(tableOf("G1")).toBe("T2");
    expect(tableOf("G2")).toBe("T2");
    expect(tableOf("G3")).toBe("T1");
    expect(plan.placements.filter((p) => p.guest_id === "G1").every((p) => p.source === "preferred_table")).toBe(true);
  });

  it("uses the table where seats were planned when no preferred table is given", () => {
    const v = venueOf([table("T1", 4), table("T2", 4)], [seat("T2", 1, "G1", 0)]);
    const plan = placeParties([party("G0", 2), party("G1", 1)], v);
    expect(plan.placements.find((p) => p.guest_id === "G1")).toMatchObject({ table_id: "T2", seat_number: 1, source: "planned" });
  });

  it("never splits a party: exception when no single table has room though total free seats suffice", () => {
    const v = venueOf([table("T1", 5), table("T2", 5)]);
    // two parties of 3 fill one table each (2 chairs left at both), then a third party of 3 arrives
    const parties = [party("A", 3, "T1"), party("B", 3, "T2"), party("C", 3)];
    const plan = placeParties(parties, v);
    checkPlan(plan, parties, v);
    expect(plan.placements.filter((p) => p.guest_id === "C")).toHaveLength(0);
    expect(plan.exceptions).toHaveLength(1);
    expect(plan.exceptions[0]).toMatchObject({ guest_id: "C", size: 3, reason: "no_table_with_room" });
    expect(plan.exceptions[0].detail).toMatch(/not split/);
    expect(plan.tables.map((t) => t.vacant)).toEqual([2, 2]);
  });

  it("packs 2,3,1,4,2 onto 6+6 chairs with no exceptions, even when preferences conflict", () => {
    const v = venueOf([table("T1", 6), table("T2", 6)]);
    const prefSets: (string | null)[][] = [
      [null, null, null, null, null],
      ["T1", "T1", "T1", "T1", "T1"],
      ["T2", "T2", "T2", "T2", "T2"],
      ["T1", "T2", "T1", "T2", "T1"],
      ["T2", "T1", "T2", "T1", "T2"],
    ];
    for (const prefs of prefSets) {
      const sizes = [2, 3, 1, 4, 2];
      const parties = sizes.map((s, i) => party(`G${i + 1}`, s, prefs[i]));
      const plan = placeParties(parties, v);
      checkPlan(plan, parties, v);
      expect(plan.exceptions).toEqual([]);
      expect(plan.placements).toHaveLength(12);
      expect(plan.tables.map((t) => t.occupied)).toEqual([6, 6]);
    }
  });

  it("maximises preferred-table matches when a perfect packing also exists", () => {
    const v = venueOf([table("T1", 6), table("T2", 6)]);
    // 4+2 and 3+2+1 are the only perfect packings; the 4 and one 2 prefer T1
    const parties = [party("A", 4, "T1"), party("B", 3, "T2"), party("C", 2, "T1"), party("D", 2, "T2"), party("E", 1, "T2")];
    const plan = placeParties(parties, v);
    expect(plan.exceptions).toEqual([]);
    const tableOf = (g: string) => plan.placements.find((p) => p.guest_id === g)!.table_id;
    expect(["A", "C"].map(tableOf)).toEqual(["T1", "T1"]);
    expect(["B", "D", "E"].map(tableOf)).toEqual(["T2", "T2", "T2"]);
  });

  it("reports an exception for a party larger than any table", () => {
    const v = venueOf([table("T1", 4), table("T2", 4)]);
    const parties = [party("BIG", 5), party("SMALL", 2)];
    const plan = placeParties(parties, v);
    checkPlan(plan, parties, v);
    expect(plan.exceptions).toHaveLength(1);
    expect(plan.exceptions[0]).toMatchObject({ guest_id: "BIG", size: 5, reason: "no_table_with_room" });
    expect(plan.exceptions[0].detail).toMatch(/larger than any table/);
    expect(plan.placements.every((p) => p.guest_id === "SMALL")).toBe(true);
  });

  it("gives every party the no_tables exception when the venue has no tables", () => {
    const parties = [party("A", 2), party("B", 1)];
    const plan = placeParties(parties, venueOf([]));
    expect(plan.placements).toEqual([]);
    expect(plan.exceptions.map((e) => [e.guest_id, e.reason])).toEqual([
      ["A", "no_tables"],
      ["B", "no_tables"],
    ]);
    expect(plan.tables).toEqual([]);
    expect(plan.chairs).toEqual([]);
  });

  it("never exceeds capacity, in total or per table", () => {
    const v = venueOf([table("T1", 3), table("T2", 5), table("T3", 2)]);
    const sizes = [4, 4, 3, 2, 2, 1, 1, 1, 5];
    const parties = sizes.map((s, i) => party(`G${i}`, s, i % 2 ? "T2" : "T1"));
    const plan = placeParties(parties, v);
    checkPlan(plan, parties, v);
    expect(plan.placements.length).toBeLessThanOrEqual(10);
    expect(plan.placements.length + plan.exceptions.reduce((a, e) => a + e.size, 0)).toBe(sizes.reduce((a, b) => a + b, 0));
  });

  it("is deterministic", () => {
    const v = venueOf([table("T1", 6), table("T2", 6), table("T3", 4, "rectangular")], [seat("T1", 2, "G3"), seat("T3", 1, "G5")]);
    const parties = [3, 2, 2, 1, 4, 1, 2].map((s, i) => party(`G${i + 1}`, s, i % 3 === 0 ? "T2" : null, i === 0));
    const a = placeParties(parties, v);
    const b = placeParties(parties, v);
    expect(a).toEqual(b);
    expect(placeParties(parties, v, { nodeLimit: 3 })).toEqual(placeParties(parties, v, { nodeLimit: 3 }));
  });

  it("frees the planned seats of guests who are not attending", () => {
    const v = venueOf([table("T1", 3)], [seat("T1", 1, "GONE"), seat("T1", 2, "GONE", 1), seat("T1", 3, "G2")]);
    const parties = [party("G1", 2), party("G2", 1)];
    const plan = placeParties(parties, v);
    checkPlan(plan, parties, v);
    expect(plan.exceptions).toEqual([]);
    // G2 keeps the planned seat 3; G1 takes the released seats 1 and 2
    expect(plan.placements.find((p) => p.guest_id === "G2")).toMatchObject({ seat_number: 3, source: "planned" });
    expect(plan.placements.filter((p) => p.guest_id === "G1").map((p) => p.seat_number)).toEqual([1, 2]);
  });

  it("does not let a planned seat of a person who is not coming (member index too high) block anyone", () => {
    const v = venueOf([table("T1", 2)], [seat("T1", 1, "G1", 3)]);
    const plan = placeParties([party("G1", 1), party("G2", 1)], v);
    expect(plan.exceptions).toEqual([]);
  });

  it("synthesises seat ids when venue.seats is empty", () => {
    const v = venueOf([table("T01", 3), table("T02", 12)]);
    const plan = placeParties([party("G1", 2)], v);
    expect(plan.chairs.map((c) => c.seat_id).slice(0, 4)).toEqual(["T01-S01", "T01-S02", "T01-S03", "T02-S01"]);
    expect(plan.chairs.some((c) => c.seat_id === "T02-S12")).toBe(true);
    expect(plan.placements[0].seat_id).toMatch(/^T0[12]-S\d\d$/);
    expect(plan.chairs.map((c) => [c.table_id, c.seat_number])).toEqual(
      [...plan.chairs].sort((a, b) => a.table_id.localeCompare(b.table_id) || a.seat_number - b.seat_number).map((c) => [c.table_id, c.seat_number]),
    );
  });

  it("uses the seat ids from venue.seats when present", () => {
    const v = venueOf([table("T1", 2)], [{ seat_id: "custom-a", table_id: "T1", seat_number: 1, planned_guest_id: "G1", party_member_index: 0 }]);
    const plan = placeParties([party("G1", 1)], v);
    expect(plan.placements[0]).toMatchObject({ seat_id: "custom-a", source: "planned" });
    expect(plan.chairs.map((c) => c.seat_id)).toEqual(["custom-a", "T1-S02"]);
  });

  it("seats a party on adjacent chairs, wrapping around a round table", () => {
    // seats 2,3,4 are planned for B; the free chairs 5,6,1 are one circular run for A
    const v = venueOf([table("T1", 6)], [seat("T1", 2, "B", 0), seat("T1", 3, "B", 1), seat("T1", 4, "B", 2)]);
    const parties = [party("A", 3), party("B", 3)];
    const plan = placeParties(parties, v);
    checkPlan(plan, parties, v);
    expect(plan.placements.filter((p) => p.guest_id === "A").map((p) => p.seat_number)).toEqual([5, 6, 1]);
    expect(plan.placements.filter((p) => p.guest_id === "B").map((p) => p.seat_number)).toEqual([2, 3, 4]);
  });

  it("does not wrap on a rectangular table", () => {
    const v = venueOf([table("T1", 6, "rectangular")], [seat("T1", 2, "B", 0), seat("T1", 3, "B", 1), seat("T1", 4, "B", 2)]);
    const plan = placeParties([party("A", 3), party("B", 3)], v);
    // free chairs are {1} and {5,6}: A must not claim a wrapped 5,6,1 run, but still sits at one table
    const seats = plan.placements.filter((p) => p.guest_id === "A").map((p) => p.seat_number).sort((a, b) => a - b);
    expect(seats).toHaveLength(3);
    expect(seats).toEqual([1, 5, 6]);
  });

  it("keeps parties contiguous when a fitting run exists", () => {
    const v = venueOf([table("T1", 8)]);
    const parties = [party("A", 3), party("B", 2), party("C", 2)];
    const plan = placeParties(parties, v);
    for (const g of ["A", "B", "C"]) {
      const s = plan.placements.filter((p) => p.guest_id === g).map((p) => p.seat_number);
      for (let i = 1; i < s.length; i++) expect((s[i] - s[i - 1] + 8) % 8).toBe(1);
    }
  });

  it("still returns a valid plan when the node limit forces the greedy fallback", () => {
    const v = venueOf([table("T1", 6), table("T2", 6), table("T3", 6)]);
    const sizes = [2, 3, 1, 4, 2, 3, 1, 2];
    const parties = sizes.map((s, i) => party(`G${i + 1}`, s, i % 2 ? "T1" : "T3"));
    for (const nodeLimit of [1, 2, 5, 20]) {
      const plan = placeParties(parties, v, { nodeLimit });
      checkPlan(plan, parties, v);
    }
    const plan = placeParties(parties, v, { nodeLimit: 1 });
    expect(plan.placements.length + plan.exceptions.reduce((a, e) => a + e.size, 0)).toBe(18);
  });

  it("handles a few hundred chairs quickly and fully", () => {
    const v = generateIllustrativeVenue(300);
    const sizes = Array.from({ length: 120 }, (_, i) => 1 + ((i * 7) % 3)); // 1..3, total 240
    const parties = sizes.map((s, i) => party(`G${i}`, s, null, i < 10));
    const plan = placeParties(parties, v);
    checkPlan(plan, parties, v);
    expect(plan.exceptions).toEqual([]);
    expect(plan.placements).toHaveLength(sizes.reduce((a, b) => a + b, 0));
  });

  it("keeps the input order of parties in the output", () => {
    const v = venueOf([table("T1", 6)]);
    const parties = [party("Z", 1, null, true), party("M", 3), party("A", 2)];
    const plan = placeParties(parties, v);
    expect([...new Set(plan.placements.map((p) => p.guest_id))]).toEqual(["Z", "M", "A"]);
  });
});

describe("generateIllustrativeVenue", () => {
  it.each([1, 6, 7, 12, 50, 120, 300])("has exactly %i chairs with unique ids", (cap) => {
    const v = generateIllustrativeVenue(cap);
    expect(v.illustrative).toBe(true);
    expect(v.name).toBe("Illustrative layout");
    expect(v.tables.reduce((a, t) => a + t.capacity, 0)).toBe(cap);
    expect(v.tables).toHaveLength(Math.ceil(cap / 6));
    expect(new Set(v.tables.map((t) => t.table_id)).size).toBe(v.tables.length);
    // chairs as placeParties sees them
    const plan = placeParties([], v);
    expect(plan.chairs).toHaveLength(cap);
    expect(new Set(plan.chairs.map((c) => c.seat_id)).size).toBe(cap);
  });

  it("names tables T01.. / Table 1.. and sizes round tables sensibly", () => {
    const v = generateIllustrativeVenue(7);
    expect(v.tables.map((t) => [t.table_id, t.table_label, t.capacity, t.shape])).toEqual([
      ["T01", "Table 1", 6, "round"],
      ["T02", "Table 2", 1, "round"],
    ]);
    expect(v.tables[0].width_m).toBe(1.8);
    expect(v.tables[0].depth_m).toBe(1.8);
    expect(v.tables[1].width_m).toBeLessThan(1.8);
    expect(v.tables[1].width_m).toBeGreaterThan(0);
  });

  it("puts every table inside the room and adds a stage and an entrance", () => {
    for (const cap of [1, 7, 50, 120, 300]) {
      const v = generateIllustrativeVenue(cap);
      const room = v.room!;
      for (const t of v.tables) {
        const r = t.width_m / 2;
        expect(t.center_x_m - r).toBeGreaterThan(0);
        expect(t.center_x_m + r).toBeLessThan(room.width_m);
        expect(t.center_y_m - r).toBeGreaterThan(0);
        expect(t.center_y_m + r).toBeLessThan(room.depth_m);
      }
      expect(v.elements.map((e) => e.element_type).sort()).toEqual(["entrance", "stage"]);
      for (const e of v.elements) {
        expect(e.x_m).toBeGreaterThanOrEqual(0);
        expect(e.x_m + e.width_m).toBeLessThanOrEqual(room.width_m);
        expect(e.y_m + e.depth_m).toBeLessThanOrEqual(room.depth_m);
      }
      // no two table centres closer than a table diameter
      for (let i = 0; i < v.tables.length; i++)
        for (let j = i + 1; j < v.tables.length; j++)
          expect(Math.hypot(v.tables[i].center_x_m - v.tables[j].center_x_m, v.tables[i].center_y_m - v.tables[j].center_y_m)).toBeGreaterThan(1.8);
    }
  });
});
