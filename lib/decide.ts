import type { Interpretation } from "./interpretation";

export type GuestStatus =
  | "INVITED"
  | "CLARIFYING"
  | "ACCEPTED"
  | "DECLINED"
  | "ATTENDING"
  | "WAITLISTED"
  | "NO_REPLY";

export type GuestState = { status: GuestStatus; clarifications_sent: number };

export type ReplyFacts = {
  /** When Gmail received the reply (not when we processed it). */
  receivedAt: Date;
  windowClosesAt: Date;
  /** When we are processing the reply (may be after it was received). */
  now: Date;
  /** A stop phrase was found in code (checked before Gemini). */
  optOut: boolean;
};

export type Decision =
  | { action: "ignore"; reason: "late" | "final" }
  | { action: "needs_label" }
  | {
      action: "update";
      status: "ACCEPTED" | "DECLINED" | "CLARIFYING";
      opted_out: boolean;
      plus_ones: number;
      dietary: { guest: string[]; plus_ones: string[][] };
      dietary_other: string[];
      replied_at: Date;
      send: "CLARIFICATION" | null;
      clarifications_sent: number;
    };

const FINAL_AFTER_CLOSE: GuestStatus[] = ["DECLINED", "ATTENDING", "WAITLISTED", "NO_REPLY"];
const MAX_CLARIFICATIONS = 1;

/**
 * Every reply rule in spec section 6, in one pure function. The model never decides a status:
 * it only supplies `label`. Call with label = null first; "needs_label" means ask Gemini, then call again.
 */
export function decide(guest: GuestState, facts: ReplyFacts, label: Interpretation | null): Decision {
  if (facts.receivedAt.getTime() >= facts.windowClosesAt.getTime()) return { action: "ignore", reason: "late" };
  if (FINAL_AFTER_CLOSE.includes(guest.status)) return { action: "ignore", reason: "final" };

  const base = {
    action: "update" as const,
    opted_out: false,
    plus_ones: 0,
    dietary: { guest: [] as string[], plus_ones: [] as string[][] },
    dietary_other: [] as string[],
    replied_at: facts.receivedAt,
    send: null,
    clarifications_sent: guest.clarifications_sent,
  };

  // Being left alone always wins, even over an earlier "yes" (DECISIONS.md).
  if (facts.optOut) return { ...base, status: "DECLINED", opted_out: true };
  if (guest.status === "ACCEPTED") return { action: "ignore", reason: "final" };
  if (!label) return { action: "needs_label" };

  switch (label.intent) {
    case "accept":
      return {
        ...base,
        status: "ACCEPTED",
        plus_ones: label.plus_ones,
        dietary: { guest: label.guest_dietary, plus_ones: label.plus_one_dietary },
        dietary_other: label.other_dietary,
      };
    case "decline":
      return { ...base, status: "DECLINED" };
    case "unsubscribe":
      return { ...base, status: "DECLINED", opted_out: true };
    case "unclear":
      // A clarification sent after the window closed could never be answered in time:
      // the guest counts as not attending, the same as staying unclear (DECISIONS.md).
      if (
        guest.status === "INVITED" &&
        guest.clarifications_sent < MAX_CLARIFICATIONS &&
        facts.now.getTime() < facts.windowClosesAt.getTime()
      ) {
        return { ...base, status: "CLARIFYING", send: "CLARIFICATION", clarifications_sent: guest.clarifications_sent + 1 };
      }
      return { ...base, status: "DECLINED" };
  }
}
