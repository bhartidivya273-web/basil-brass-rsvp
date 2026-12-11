import type { EventExtras, Venue } from "./venue";
import type { EventInfo, GuestRow } from "./parseWorkbook";

export type StoredGuest = GuestRow & { pk: number };

/** One outgoing email, as logged in the `messages` table. */
export type OutgoingLog = {
  eventPk: number | null;
  guestPk: number | null;
  kind: "INVITATION" | "UPLOAD_PROBLEM" | "REMINDER" | "ESCALATION" | "FINAL_HEADCOUNT" | "CONFIRMATION" | "WAITLIST";
  to: string;
  subject: string;
  text: string;
  messageId: string | null;
  /** Message-ID header of the sent email, for matching replies (In-Reply-To / References). */
  rfcMessageId?: string | null;
};

/** A guest as the tick needs it. */
export type ActiveGuest = {
  pk: number;
  guest_id: string;
  name: string;
  email: string;
  status: import("./decide").GuestStatus;
  clarifications_sent: number;
  invite_sent_at: Date | null;
  vip: boolean;
  position: number;
  plus_ones: number;
  seats: number;
  dietary: { guest: string[]; plus_ones: string[][] };
  replied_at: Date | null;
  reminders_sent: number;
  last_email_at: Date | null;
  /** Escalation email sent (silent VIP). */
  escalated: boolean;
  /** Confirmation or waitlist email sent at close. */
  close_email_sent: boolean;
};

/** A RUNNING event (or one CLOSED in the last day, for logging late replies), with its guests in file order. */
export type ActiveRun = {
  eventPk: number;
  event_id: string;
  name: string;
  status: "RUNNING" | "CLOSED";
  t0: Date;
  window_closes_at: Date;
  capacity: number;
  host_email: string;
  reminder_gap_minutes: number;
  final_sent: boolean;
  guests: ActiveGuest[];
};

/** What a successful send changes, recorded together with its log row. */
export type SentEffect =
  | { kind: "reminder"; guestPk: number }
  | { kind: "escalation"; guestPk: number }
  | { kind: "close_email"; guestPk: number }
  | { kind: "final"; eventPk: number };

/** An inbox message we looked at and will never look at again. Unknown senders keep no content. */
export type SeenMessage = {
  gmailId: string;
  kind: "OURS" | "BOUNCE" | "UNKNOWN_SENDER" | "LATE" | "AFTER_FINAL";
  receivedAt: Date;
  eventPk?: number;
  guestPk?: number;
  from?: string;
  subject?: string;
  body?: string;
};

/** A processed reply: the guest's new state, the reply itself, and the clarification if one was sent. */
export type AppliedReply = {
  guestPk: number;
  status: "ACCEPTED" | "DECLINED" | "CLARIFYING";
  opted_out: boolean;
  plus_ones: number;
  dietary: { guest: string[]; plus_ones: string[][] };
  dietary_other: string[];
  replied_at: Date;
  clarifications_sent: number;
  reply: { gmailId: string; from: string; subject: string; body: string; receivedAt: Date };
  clarification: {
    messageId: string;
    rfcMessageId?: string | null;
    to: string;
    subject: string;
    text: string;
    at: Date;
  } | null;
};

/** Everything the tick needs from the database. */
export interface TickStore {
  /**
   * Take the single tick lock for `leaseMs`. Fails if another tick holds it, or (when minGapMs > 0)
   * if a tick started less than minGapMs ago.
   */
  tryLock(now: Date, leaseMs: number, minGapMs: number): Promise<boolean>;
  unlock(): Promise<void>;
  /** Newest first. */
  activeRuns(now: Date): Promise<ActiveRun[]>;
  /** Which of these Gmail ids we have already sent or seen. */
  knownMessageIds(ids: string[]): Promise<Set<string>>;
  recordSeen(m: SeenMessage): Promise<void>;
  /** Guest update + reply log (+ clarification log) in one statement, so a reply is never half-applied. */
  applyReply(a: AppliedReply): Promise<void>;
  recordInviteSent(guestPk: number, at: Date, log: OutgoingLog): Promise<void>;
  /**
   * RUNNING → CLOSED with every guest's final status and seats, in one statement.
   * Returns false (and changes nothing) if the event was not RUNNING, so a close happens once.
   */
  closeRun(eventPk: number, outcomes: { pk: number; status: string; seats: number }[]): Promise<boolean>;
  /** Message-ID header → guest, for every email we sent to guests of these events. */
  outgoingReferences(eventPks: number[]): Promise<Map<string, number>>;
  /** Mark a send as done (reminder count, escalated, close email, final_sent) and log it, in one statement. */
  markSent(effect: SentEffect, at: Date, log: OutgoingLog): Promise<void>;
  /** Gmail ids of the emails already sent to this guest (invitation, reminders), newest first. */
  outgoingGmailIds?(guestPk: number): Promise<string[]>;
}

/** Everything the upload flow needs from the database. */
/** Optional venue information saved with the event (never changes capacity or any rule). */
export type EventDetails = { extras?: EventExtras; venue?: Venue | null };

export interface Store {
  /**
   * Save a new run of an event with its guests (status INVITED, nothing sent yet).
   * Earlier RUNNING runs with the same event ID become REPLACED and are never emailed again.
   * Sets t0 and window_closes_at = t0 + rsvp_window_minutes.
   */
  createRun(event: EventInfo, guests: GuestRow[], t0: Date, details?: EventDetails): Promise<{ eventPk: number; guests: StoredGuest[] }>;
  /** Mark a guest's invitation as sent (only call after the mail server accepted it) and log it. */
  recordInviteSent(guestPk: number, at: Date, log: OutgoingLog): Promise<void>;
  /** Log an outgoing email that isn't tied to a guest (e.g. the host upload-problem email). */
  logOutgoing(log: OutgoingLog): Promise<void>;
}
