import { describe, it, expect } from "vitest";
import { dietPeople, summariseDiet } from "@/lib/dietaryReport";

describe("dietary report", () => {
  const guests = [
    { guest_id: "G1", name: "A", seatsOrParty: 2, dietary: { guest: ["vegetarian"], plus_ones: [["vegan"]] } },
    { guest_id: "G2", name: "B", seatsOrParty: 3, dietary: { guest: [], plus_ones: [["jain", "nut-allergy"], []] } },
    { guest_id: "G3", name: "C", seatsOrParty: 1, dietary: { guest: [], plus_ones: [] } },
  ];
  it("counts every person, including the people a guest brings", () => {
    const people = dietPeople(guests);
    expect(people).toHaveLength(6);
    expect(people.filter((p) => p.guest_id === "G2").map((p) => p.stated)).toEqual([false, true, false]);
  });
  it("never says 'no requirement': missing information is 'none stated'", () => {
    const s = summariseDiet(dietPeople(guests));
    expect(s.people).toBe(6);
    expect(s.withRequirements).toBe(3);
    expect(s.noneStated).toBe(3);
  });
  it("counts per requirement and explains overlap", () => {
    const s = summariseDiet(dietPeople(guests));
    expect(Object.fromEntries(s.byTerm.map((t) => [t.term, t.count]))).toEqual({ vegetarian: 1, vegan: 1, jain: 1, "nut-allergy": 1 });
    expect(s.overlaps).toBe(true); // one person has two requirements: 4 counts for 3 people
    expect(s.allergies).toBe(1);
  });
});
