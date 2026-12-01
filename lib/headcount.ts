import { DIETARY_VOCAB, normaliseRequirement, type DietaryTerm } from "./dietary";
import { subjectTag, type EmailContent } from "./templates";
import type { FinalStatus } from "./close";

export type StoredDietary = { guest: string[]; plus_ones: string[][] };

export type HeadcountGuest = {
  guest_id: string;
  status: FinalStatus;
  seats: number;
  dietary: StoredDietary;
};

const FINAL: FinalStatus[] = ["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"];

/**
 * Order of the dietary lines. The brief's example starts "vegetarian: 1 / vegan: 0 / ...", so
 * "none" goes last rather than first (DECISIONS.md). Every term is always listed, zeros included.
 */
export const HEADCOUNT_DIET_ORDER: DietaryTerm[] = [...DIETARY_VOCAB.filter((t) => t !== "none"), "none"];

const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);

/** The `guests.dietary` jsonb, read defensively (rows created before any reply hold `[]`). */
export function parseStoredDietary(raw: unknown): StoredDietary {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { guest: [], plus_ones: [] };
  const r = raw as { guest?: unknown; plus_ones?: unknown };
  return {
    guest: strings(r.guest),
    plus_ones: Array.isArray(r.plus_ones) ? r.plus_ones.map(strings) : [],
  };
}

/** Spec 9.1 and 10: every seat of every ATTENDING guest; a seat with no requirement counts as "none". */
export function countDietary(guests: HeadcountGuest[]): Record<DietaryTerm, number> {
  const counts = Object.fromEntries(DIETARY_VOCAB.map((t) => [t, 0])) as Record<DietaryTerm, number>;
  const countSeat = (reqs: string[]) => {
    const terms = new Set<DietaryTerm>();
    for (const r of reqs) {
      const t = (DIETARY_VOCAB as readonly string[]).includes(r) ? (r as DietaryTerm) : normaliseRequirement(r);
      if (t && t !== "none") terms.add(t);
    }
    if (terms.size === 0) counts.none++;
    for (const t of terms) counts[t]++;
  };
  for (const g of guests) {
    if (g.status !== "ATTENDING") continue;
    countSeat(g.dietary.guest);
    for (let i = 0; i < g.seats - 1; i++) countSeat(g.dietary.plus_ones[i] ?? []);
  }
  return counts;
}

/** The host's Final headcount: exactly the brief's format, nothing before the guest lines. */
export function buildFinalHeadcount(eventId: string, guestsInFileOrder: HeadcountGuest[]): EmailContent {
  for (const g of guestsInFileOrder) {
    if (!FINAL.includes(g.status)) throw new Error(`Final headcount needs final statuses; ${g.guest_id} is ${g.status}`);
  }
  const lines = guestsInFileOrder.map((g) => `${g.guest_id} | ${g.status} | ${g.status === "ATTENDING" ? g.seats : 0}`);
  const total = guestsInFileOrder.reduce((s, g) => s + (g.status === "ATTENDING" ? g.seats : 0), 0);
  const counts = countDietary(guestsInFileOrder);
  return {
    subject: `${subjectTag(eventId)} Final headcount`,
    text: [
      ...lines,
      "",
      `Total headcount (including plus-ones): ${total}`,
      "",
      "Dietary requirements:",
      ...HEADCOUNT_DIET_ORDER.map((t) => `${t}: ${counts[t]}`),
    ].join("\n"),
  };
}
