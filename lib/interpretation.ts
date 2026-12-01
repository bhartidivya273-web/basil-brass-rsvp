import { normaliseDietary } from "./dietary";

export type Intent = "accept" | "decline" | "unsubscribe" | "unclear";

/**
 * What a reply means, after code has checked Gemini's answer.
 * Diets are per seat: the guest, then one list per plus-one (empty list = no requirement).
 */
export type Interpretation = {
  intent: Intent;
  plus_ones: number;
  guest_dietary: string[];
  plus_one_dietary: string[][];
  /** Original wording of anything that mapped to "other", for the host to read. */
  other_dietary: string[];
};

const INTENTS: Intent[] = ["accept", "decline", "unsubscribe", "unclear"];
const MAX_PLUS_ONES = 10_000;

function strings(x: unknown): string[] {
  if (typeof x === "string") return [x];
  if (Array.isArray(x)) return x.filter((v): v is string => typeof v === "string");
  if (x && typeof x === "object" && "requirements" in x) return strings((x as { requirements: unknown }).requirements);
  return [];
}

function clampPlusOnes(x: unknown): number {
  let n = 0;
  if (typeof x === "number") n = x;
  else if (typeof x === "string" && /^\s*\d+(\.\d+)?\s*$/.test(x)) n = Number(x);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), MAX_PLUS_ONES);
}

/** Never trust the model: unknown intent → unclear, plus_ones → whole number ≥ 0, diets → vocabulary. */
export function normaliseInterpretation(raw: unknown): Interpretation {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const intent: Intent = INTENTS.includes(r.intent as Intent) ? (r.intent as Intent) : "unclear";
  if (intent !== "accept") {
    return { intent, plus_ones: 0, guest_dietary: [], plus_one_dietary: [], other_dietary: [] };
  }

  const plus_ones = clampPlusOnes(r.plus_ones);
  const other: string[] = [];
  const guest = normaliseDietary(strings(r.guest_dietary));
  other.push(...guest.other);

  const rawOthers = Array.isArray(r.plus_one_dietary) ? r.plus_one_dietary : [];
  const plus_one_dietary: string[][] = [];
  for (let i = 0; i < plus_ones; i++) {
    const n = normaliseDietary(i < rawOthers.length ? strings(rawOthers[i]) : []);
    other.push(...n.other);
    plus_one_dietary.push(n.requirements);
  }

  return { intent, plus_ones, guest_dietary: guest.requirements, plus_one_dietary, other_dietary: other };
}
