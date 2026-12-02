import { DIETARY_VOCAB } from "./dietary";

/**
 * Dietary needs, per PERSON (not per invitation), from the structured replies.
 * A reply gives a list for the guest and one list per person they bring. An empty list means
 * "none stated": the reply cannot tell us whether that is "no requirement" or "didn't say", so
 * the product says "none stated" and never claims "no requirement".
 */

export type DietGroup = "allergy" | "religious" | "preference" | "other";

export const DIET_META: Record<string, { label: string; group: DietGroup }> = {
  "nut-allergy": { label: "Nut allergy", group: "allergy" },
  "gluten-free": { label: "Gluten-free", group: "allergy" },
  "dairy-free": { label: "Dairy-free", group: "allergy" },
  jain: { label: "Jain", group: "religious" },
  halal: { label: "Halal", group: "religious" },
  "no-beef": { label: "No beef", group: "religious" },
  "no-pork": { label: "No pork", group: "religious" },
  vegetarian: { label: "Vegetarian", group: "preference" },
  vegan: { label: "Vegan", group: "preference" },
  eggless: { label: "Eggless", group: "preference" },
  other: { label: "Other (as written)", group: "other" },
};

export const GROUP_LABEL: Record<DietGroup, string> = {
  allergy: "Allergies and intolerances",
  religious: "Religious and cultural",
  preference: "Preferences",
  other: "Other",
};

export type DietPerson = {
  guest_id: string;
  name: string;
  /** 0 = the invited guest, 1 = first person they bring, ... */
  member_index: number;
  requirements: string[];
  /** True when the reply named at least one requirement for this person. */
  stated: boolean;
  table_id?: string | null;
};

export type DietSummary = {
  people: number;
  /** People with at least one stated requirement. */
  withRequirements: number;
  noneStated: number;
  /** Count of people per requirement (one person can appear under several). */
  byTerm: { term: string; label: string; group: DietGroup; count: number }[];
  /** True when the per-requirement counts add up to more than the number of people. */
  overlaps: boolean;
  allergies: number;
};

export function dietPeople(
  guests: { guest_id: string; name: string; seatsOrParty: number; dietary: { guest: string[]; plus_ones: string[][] } }[],
): DietPerson[] {
  const out: DietPerson[] = [];
  for (const g of guests) {
    for (let i = 0; i < g.seatsOrParty; i++) {
      const req = i === 0 ? g.dietary.guest : (g.dietary.plus_ones[i - 1] ?? []);
      out.push({ guest_id: g.guest_id, name: g.name, member_index: i, requirements: req, stated: req.length > 0 });
    }
  }
  return out;
}

export function summariseDiet(people: DietPerson[]): DietSummary {
  const counts = new Map<string, number>();
  for (const p of people) for (const t of new Set(p.requirements)) counts.set(t, (counts.get(t) ?? 0) + 1);
  const known = DIETARY_VOCAB.filter((t) => t !== "none") as string[];
  const byTerm = [...counts.entries()]
    .map(([term, count]) => ({ term, label: DIET_META[term]?.label ?? term, group: DIET_META[term]?.group ?? ("other" as DietGroup), count }))
    .sort((a, b) => known.indexOf(a.term) - known.indexOf(b.term) || b.count - a.count);
  const withRequirements = people.filter((p) => p.stated).length;
  const total = byTerm.reduce((s, t) => s + t.count, 0);
  return {
    people: people.length,
    withRequirements,
    noneStated: people.length - withRequirements,
    byTerm,
    overlaps: total > withRequirements,
    allergies: byTerm.filter((t) => t.group === "allergy").reduce((s, t) => s + t.count, 0),
  };
}
