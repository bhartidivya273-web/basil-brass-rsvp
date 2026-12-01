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

const THREE_QUESTIONS = [
  "1. Are you coming?",
  "2. Are you bringing anyone? If so, how many people?",
  "3. Do you or anyone you bring have any dietary requirements?",
];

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
      ...THREE_QUESTIONS,
      "",
      `Please reply by ${formatIst(replyBy)}.`,
      "",
      SIGN_OFF,
    ].join("\n"),
  };
}

/** At most 2 per guest, only before the window closes (spec 6.2 and 15). */
export function reminderEmail(
  event: Pick<EventInfo, "event_id" | "event_name">,
  guest: Pick<GuestRow, "name">,
  replyBy: Date,
): EmailContent {
  return {
    subject: `${subjectTag(event.event_id)} Reminder: are you joining us at ${event.event_name}?`,
    text: [
      `Dear ${firstName(guest.name)},`,
      "",
      `A quick reminder about ${event.event_name}. We haven't heard from you yet.`,
      "",
      "Just reply to this email in your own words and tell us:",
      ...THREE_QUESTIONS,
      "",
      `Please reply by ${formatIst(replyBy)}.`,
      "",
      SIGN_OFF,
    ].join("\n"),
  };
}

function describeSeatDiet(reqs: string[]): string {
  return reqs.length ? reqs.join(", ") : "none";
}

/** Sent at window close to every ATTENDING guest (spec 7, decision 10). */
export function confirmationEmail(
  event: Pick<EventInfo, "event_id" | "event_name">,
  guest: Pick<GuestRow, "name">,
  seats: number,
  dietary: { guest: string[]; plus_ones: string[][] },
): EmailContent {
  const others = Math.max(0, seats - 1);
  const who = others === 0 ? "just you" : `you and ${others} ${others === 1 ? "guest" : "guests"}`;
  const dietLines =
    others === 0
      ? [`- You: ${describeSeatDiet(dietary.guest)}`]
      : [
          `- You: ${describeSeatDiet(dietary.guest)}`,
          ...Array.from({ length: others }, (_, i) => `- Guest ${i + 1}: ${describeSeatDiet(dietary.plus_ones[i] ?? [])}`),
        ];
  return {
    subject: `${subjectTag(event.event_id)} You're confirmed for ${event.event_name}`,
    text: [
      `Dear ${firstName(guest.name)},`,
      "",
      `You're confirmed for ${event.event_name}.`,
      "",
      `Seats reserved: ${seats} (${who}).`,
      "Dietary requirements we recorded:",
      ...dietLines,
      "",
      "No further action is needed. We look forward to seeing you.",
      "",
      SIGN_OFF,
    ].join("\n"),
  };
}

/** Sent at window close to every WAITLISTED guest. Says "waitlist" plainly and promises nothing (spec 7, 15). */
export function waitlistEmail(
  event: Pick<EventInfo, "event_id" | "event_name">,
  guest: Pick<GuestRow, "name">,
): EmailContent {
  return {
    subject: `${subjectTag(event.event_id)} You're on the waitlist for ${event.event_name}`,
    text: [
      `Dear ${firstName(guest.name)},`,
      "",
      "Thank you for your reply.",
      "",
      `You are on the waitlist for ${event.event_name}. We do not currently have a seat for you.`,
      "",
      "We will contact you only if a seat becomes available and the host decides to offer it to you. You don't need to do anything for now.",
      "",
      SIGN_OFF,
    ].join("\n"),
  };
}

/** To the host, one per silent VIP, at window close, before the Final headcount (spec 9.2). */
export function escalationEmail(
  event: Pick<EventInfo, "event_id" | "event_name">,
  guest: Pick<GuestRow, "guest_id" | "name" | "email">,
  closedAt: Date,
): EmailContent {
  return {
    subject: `${subjectTag(event.event_id)} ESCALATION [${guest.guest_id}]`,
    text: [
      `VIP guest ${guest.guest_id} never replied to the invitation for ${event.event_name}.`,
      "",
      `Guest ID: ${guest.guest_id}`,
      `Name: ${guest.name}`,
      `Email: ${guest.email}`,
      "",
      `The RSVP window closed at ${formatIst(closedAt)} with no reply from this guest.`,
      `They are not counted in the final headcount (${guest.guest_id} | NO_REPLY | 0).`,
      "",
      "It is your call whether to hold a seat for them. We will not email them again.",
      "",
      "Basil & Brass RSVP",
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
