/** The fixed list every count uses (spec section 10). "none" = a seat with no requirement. */
export const DIETARY_VOCAB = [
  "none",
  "vegetarian",
  "vegan",
  "jain",
  "gluten-free",
  "dairy-free",
  "nut-allergy",
  "halal",
  "no-beef",
  "no-pork",
  "eggless",
  "other",
] as const;

export type DietaryTerm = (typeof DIETARY_VOCAB)[number];

const NO_REQUIREMENT =
  /^(?:none|no|nothing|nil|n\/?a|anything|no requirements?|no (?:dietary )?(?:requirements?|restrictions?|preferences?)|eats? (?:everything|anything))$/;

/** Checked in order: the first match wins (vegan before veg, jain before veg). */
const RULES: [RegExp, DietaryTerm][] = [
  [/\bvegan\b|plant[\s-]?based/, "vegan"],
  [/\bjain\b/, "jain"],
  [/\b(?:veg|vegetarian|veggie|no meat)\b|pure veg/, "vegetarian"],
  [/gluten|coeliac|celiac/, "gluten-free"],
  [/dairy|lactose|no milk/, "dairy-free"],
  [/\bnuts?\b|peanut|tree[\s-]?nut/, "nut-allergy"],
  [/\bhalal\b/, "halal"],
  [/\bbeef\b/, "no-beef"],
  [/\bpork\b|\bham\b/, "no-pork"],
  [/\beggs?\b|\beggless\b|egg[\s-]?free/, "eggless"],
];

/** One requirement as a guest or Gemini wrote it → a vocabulary term, or null for "no requirement". */
export function normaliseRequirement(raw: string): Exclude<DietaryTerm, "none"> | null {
  const s = raw.toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (/\bnon[\s-]?veg/.test(s)) return null;
  if (NO_REQUIREMENT.test(s)) return null;
  for (const [re, term] of RULES) if (re.test(s)) return term as Exclude<DietaryTerm, "none">;
  return "other";
}

/** A list → unique vocabulary terms (no "none"), plus the original text of anything that became "other". */
export function normaliseDietary(list: string[]): { requirements: string[]; other: string[] } {
  const requirements: string[] = [];
  const other: string[] = [];
  for (const raw of list) {
    const term = normaliseRequirement(raw);
    if (!term) continue;
    if (term === "other") other.push(raw.trim());
    if (!requirements.includes(term)) requirements.push(term);
  }
  return { requirements, other };
}
