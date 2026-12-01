import { allocate } from "./allocate";
import type { GuestStatus } from "./decide";

export type CloseGuest = {
  pk: number;
  vip: boolean;
  status: GuestStatus;
  plus_ones: number;
  replied_at: Date | null;
  position: number;
};

export type FinalStatus = "ATTENDING" | "WAITLISTED" | "DECLINED" | "NO_REPLY";
export type CloseOutcome = { pk: number; status: FinalStatus; seats: number; escalate: boolean };

/**
 * Every guest's final status at window close, in the input (file) order:
 * ACCEPTED → seated or waitlisted by allocate(); INVITED → NO_REPLY (a VIP is escalated);
 * CLARIFYING → DECLINED (asked once, never clarified in time); DECLINED stays.
 */
export function computeClose(guests: CloseGuest[], capacity: number): { outcomes: CloseOutcome[]; total: number } {
  const accepted = guests.filter((g) => g.status === "ACCEPTED");
  const a = allocate(
    accepted.map((g) => ({
      pk: g.pk,
      vip: g.vip,
      plus_ones: g.plus_ones,
      replied_at: g.replied_at ?? new Date(8.64e15),
      position: g.position,
    })),
    capacity,
  );
  const seated = new Map(a.attending.map((x) => [x.pk, x.seats]));

  const outcomes = guests.map((g): CloseOutcome => {
    switch (g.status) {
      case "ACCEPTED":
        return seated.has(g.pk)
          ? { pk: g.pk, status: "ATTENDING", seats: seated.get(g.pk)!, escalate: false }
          : { pk: g.pk, status: "WAITLISTED", seats: 0, escalate: false };
      case "INVITED":
        return { pk: g.pk, status: "NO_REPLY", seats: 0, escalate: g.vip };
      case "ATTENDING":
      case "WAITLISTED":
      case "NO_REPLY":
        return { pk: g.pk, status: g.status, seats: 0, escalate: false };
      default: // CLARIFYING, DECLINED
        return { pk: g.pk, status: "DECLINED", seats: 0, escalate: false };
    }
  });
  return { outcomes, total: a.total };
}

export const MAX_REMINDERS = 2;

/**
 * Spec 6.2 and 8: a guest who hasn't replied gets a reminder once `gapMinutes` have passed
 * since our last email to them, at most twice, and never at or after the window closes.
 */
export function reminderDue(
  g: { status: GuestStatus; invite_sent_at: Date | null; reminders_sent: number; last_email_at: Date | null },
  gapMinutes: number,
  windowClosesAt: Date,
  now: Date,
): boolean {
  if (g.status !== "INVITED" || !g.invite_sent_at) return false;
  if (g.reminders_sent >= MAX_REMINDERS) return false;
  if (now.getTime() >= windowClosesAt.getTime()) return false;
  const last = (g.last_email_at ?? g.invite_sent_at).getTime();
  return now.getTime() - last >= gapMinutes * 60_000;
}
