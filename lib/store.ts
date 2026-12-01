import type { EventInfo, GuestRow } from "./parseWorkbook";

export type StoredGuest = GuestRow & { pk: number };

/** One outgoing email, as logged in the `messages` table. */
export type OutgoingLog = {
  eventPk: number | null;
  guestPk: number | null;
  kind: "INVITATION" | "UPLOAD_PROBLEM";
  to: string;
  subject: string;
  text: string;
  messageId: string | null;
};

/** Everything the upload flow needs from the database. */
export interface Store {
  /**
   * Save a new run of an event with its guests (status INVITED, nothing sent yet).
   * Earlier RUNNING runs with the same event ID become REPLACED and are never emailed again.
   * Sets t0 and window_closes_at = t0 + rsvp_window_minutes.
   */
  createRun(event: EventInfo, guests: GuestRow[], t0: Date): Promise<{ eventPk: number; guests: StoredGuest[] }>;
  /** Mark a guest's invitation as sent (only call after the mail server accepted it) and log it. */
  recordInviteSent(guestPk: number, at: Date, log: OutgoingLog): Promise<void>;
  /** Log an outgoing email that isn't tied to a guest (e.g. the host upload-problem email). */
  logOutgoing(log: OutgoingLog): Promise<void>;
}
