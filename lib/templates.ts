import type { EventInfo, GuestRow } from "./parseWorkbook";

/**
 * Every email the system sends is built here, from fixed text. The AI never writes email text.
 * Plain text only, no links. Never mention internal rules, VIP status, other guests or any caterer.
 */
export type EmailContent = { subject: string; text: string };

const SIGN_OFF = "Warm regards,\nBasil & Brass Events";

/** e.g. "3:45 pm IST on Tue 1 Dec 2026" */
export function formatIst(d: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const period = String(parts.dayPeriod ?? "").toLowerCase().replace(/\./g, "");
  return `${parts.hour}:${parts.minute} ${period} IST on ${parts.weekday} ${parts.day} ${parts.month} ${parts.year}`;
}

export function subjectTag(eventId: string | null): string {
  return `[${eventId || "EVENT"}]`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

export function invitationEmail(
  event: Pick<EventInfo, "event_id" | "event_name">,
  guest: Pick<GuestRow, "name">,
  replyBy: Date,
): EmailContent {
  return {
    subject: `${subjectTag(event.event_id)} You're invited: ${event.event_name}. Will you join us?`,
    text: [
      `Dear ${firstName(guest.name)},`,
      "",
      `You're invited to ${event.event_name}, organised by Basil & Brass Events.`,
      "",
      "Please reply to this email in your own words and tell us:",
      "1. Are you coming?",
      "2. Are you bringing anyone? If so, how many people?",
      "3. Do you or anyone you bring have any dietary requirements?",
      "",
      `Please reply by ${formatIst(replyBy)}.`,
      "",
      SIGN_OFF,
    ].join("\n"),
  };
}

/** Sent at most once per guest, for a "maybe" or otherwise unclear reply (spec 6.3 and 15). */
export function clarificationEmail(
  event: Pick<EventInfo, "event_id" | "event_name">,
  guest: Pick<GuestRow, "name">,
  replyBy: Date,
): EmailContent {
  return {
    subject: `${subjectTag(event.event_id)} Quick check: are you coming to ${event.event_name}?`,
    text: [
      `Dear ${firstName(guest.name)},`,
      "",
      "Thanks for your note. We weren't sure if you're coming.",
      "Could you reply with a simple yes or no?",
      "",
      "If yes, please also tell us how many people you're bringing (if any), and any dietary requirements.",
      "",
      `This is the last time we'll ask. Please reply by ${formatIst(replyBy)}.`,
      "",
      SIGN_OFF,
    ].join("\n"),
  };
}

export function uploadProblemEmail(eventId: string | null, errors: string[]): EmailContent {
  return {
    subject: `${subjectTag(eventId)} Upload problem: no emails were sent to guests`,
    text: [
      "Hello,",
      "",
      `The guest list uploaded${eventId ? ` for ${eventId}` : ""} could not be used, so no emails were sent to guests.`,
      "",
      "Problems found:",
      ...errors.map((e) => `- ${e}`),
      "",
      "Please fix these in the Excel file and upload it again.",
      "",
      "Basil & Brass RSVP",
    ].join("\n"),
  };
}
