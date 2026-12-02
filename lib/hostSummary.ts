import { countDietary, HEADCOUNT_DIET_ORDER, type StoredDietary } from "./headcount";
import type { DietaryTerm } from "./dietary";

/** A guest as the host's live view sees it. Public page: ID and name only, never email or reply text. */
export type BoardGuest = {
  guest_id: string;
  /** Optional so callers that only count (the summary) need no name. */
  name?: string;
  status: string;
  vip: boolean;
  seats: number;
  plus_ones: number;
  dietary: StoredDietary;
};

export type HostSummary = {
  /** Before close: what has been asked for so far. After close: the final figures. */
  phase: "live" | "final";
  capacity: number;
  counts: { accepted: number; declined: number; clarifying: number; waiting: number; waitlisted: number; no_reply: number };
  /** Seats: requested by accepted parties (live) or allocated (final). */
  seats: number;
  dietary: { term: DietaryTerm; count: number }[];
};

/**
 * The host's running picture. Live: accepted parties count as if seated (provisional, before
 * allocation, so seats may exceed capacity). Final: exactly what the Final headcount email says.
 */
export function hostSummary(eventStatus: string, capacity: number, guests: BoardGuest[]): HostSummary {
  const final = eventStatus === "CLOSED";
  const n = (pred: (g: BoardGuest) => boolean) => guests.filter(pred).length;
  const counts = {
    accepted: n((g) => g.status === "ACCEPTED" || g.status === "ATTENDING"),
    declined: n((g) => g.status === "DECLINED"),
    clarifying: n((g) => g.status === "CLARIFYING"),
    waiting: n((g) => g.status === "INVITED"),
    waitlisted: n((g) => g.status === "WAITLISTED"),
    no_reply: n((g) => g.status === "NO_REPLY"),
  };
  const seated = guests
    .filter((g) => (final ? g.status === "ATTENDING" : g.status === "ACCEPTED"))
    .map((g) => ({
      guest_id: g.guest_id,
      status: "ATTENDING" as const,
      seats: final ? g.seats : 1 + g.plus_ones,
      dietary: g.dietary,
    }));
  const diet = countDietary(seated);
  return {
    phase: final ? "final" : "live",
    capacity,
    counts,
    seats: seated.reduce((s, g) => s + g.seats, 0),
    dietary: HEADCOUNT_DIET_ORDER.map((term) => ({ term, count: diet[term] })),
  };
}
