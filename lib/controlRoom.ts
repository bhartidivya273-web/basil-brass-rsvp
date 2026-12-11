import type { StoredDietary } from "./headcount";
import type { EventExtras, Venue } from "./venue";

/**
 * The host's control room: one row per guest, the message log, and a timeline built only from
 * what really happened. Public page (no login). By the host's decision (DECISIONS.md, 2026-12-11)
 * it shows the text of every email sent and every reply received, but never an email address:
 * addresses inside that text are masked with maskEmails().
 */

export type ControlGuest = {
  guest_id: string;
  name: string;
  vip: boolean;
  status: string;
  plus_ones: number;
  seats: number;
  dietary: StoredDietary;
  invited_at: string | null;
  reminders_sent: number;
  clarifications_sent: number;
  last_email_at: string | null;
  replied_at: string | null;
  opted_out: boolean;
  escalated: boolean;
  preferred_table_id: string | null;
  group_label: string | null;
};

export type ControlMessage = {
  id: number;
  direction: "IN" | "OUT";
  kind: string;
  guest_id: string | null;
  subject: string | null;
  /** The email or reply text, with any email address masked. Null if none was stored. */
  body?: string | null;
  at: string;
};

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Replaces every email address in `text` with "[email hidden]". */
export function maskEmails(text: string): string {
  return text.replace(EMAIL_RE, "[email hidden]");
}

export type ControlEvent = {
  event_id: string;
  name: string;
  status: string;
  capacity: number;
  t0: string;
  window_closes_at: string;
  final_sent: boolean;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
  /** Venue name, event type, start time and the venue layout, when the host supplied them. */
  details: { extras?: EventExtras; venue?: Venue | null } | null;
};

export type ControlSnapshot = {
  event: ControlEvent | null;
  guests: ControlGuest[];
  messages: ControlMessage[];
};

export type TimelineEntry = { at: string; title: string; detail?: string; tone: "info" | "ok" | "warn" };

/** Plain words for each message kind. */
export const KIND_LABEL: Record<string, string> = {
  INVITATION: "Invitation",
  REMINDER: "Reminder",
  CLARIFICATION: "Clarifying email",
  CONFIRMATION: "Confirmation",
  WAITLIST: "Waitlist note",
  ESCALATION: "VIP escalation",
  FINAL_HEADCOUNT: "Final headcount",
  REPLY: "Guest reply",
  LATE: "Late reply (ignored)",
  AFTER_FINAL: "Reply after final (ignored)",
  BOUNCE: "Bounced email",
};

/** Guests only, host only: which kinds go to the host. */
export const HOST_KINDS = new Set(["ESCALATION", "FINAL_HEADCOUNT"]);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Milestones from real timestamps: the first and last of each kind of email, the first reply,
 * the window closing and the final headcount. Nothing is invented; a milestone that hasn't
 * happened yet is not listed (the window close is listed as upcoming only until it passes).
 */
export function buildTimeline(snap: ControlSnapshot, now: Date): TimelineEntry[] {
  const ev = snap.event;
  if (!ev) return [];
  const out: TimelineEntry[] = [{ at: ev.t0, title: "Sending started", detail: `${ev.event_id}, ${plural(snap.guests.length, "guest")}`, tone: "info" }];

  const by = new Map<string, ControlMessage[]>();
  for (const m of snap.messages) {
    const list = by.get(m.kind) ?? [];
    list.push(m);
    by.set(m.kind, list);
  }
  const span = (kind: string) => {
    const list = (by.get(kind) ?? []).slice().sort((a, b) => a.at.localeCompare(b.at));
    return list.length ? { n: list.length, first: list[0].at, last: list[list.length - 1].at } : null;
  };

  const inv = span("INVITATION");
  if (inv) out.push({ at: inv.last, title: "Invitations sent", detail: plural(inv.n, "invitation"), tone: "ok" });
  const reply = span("REPLY");
  if (reply) out.push({ at: reply.first, title: "First reply read", tone: "ok" });
  const rem = span("REMINDER");
  if (rem) out.push({ at: rem.first, title: "Reminders going out", detail: `${plural(rem.n, "reminder")} so far, two per guest at most`, tone: "info" });
  const clar = span("CLARIFICATION");
  if (clar) out.push({ at: clar.first, title: "Clarifying emails", detail: `${plural(clar.n, "email")}, one per guest at most`, tone: "info" });

  const closes = new Date(ev.window_closes_at);
  out.push({
    at: ev.window_closes_at,
    title: closes <= now ? "RSVP window closed" : "RSVP window closes",
    detail: closes <= now ? undefined : "Upcoming",
    tone: closes <= now ? "ok" : "info",
  });

  const esc = span("ESCALATION");
  if (esc) out.push({ at: esc.first, title: "VIP escalations sent to the host", detail: plural(esc.n, "escalation"), tone: "warn" });
  const conf = span("CONFIRMATION");
  const wait = span("WAITLIST");
  if (conf || wait) {
    const first = [conf?.first, wait?.first].filter((x): x is string => !!x).sort()[0];
    out.push({ at: first, title: "Seats given out", detail: `${plural(conf?.n ?? 0, "confirmation")}, ${plural(wait?.n ?? 0, "waitlist note")}`, tone: "ok" });
  }
  const fin = span("FINAL_HEADCOUNT");
  if (fin) out.push({ at: fin.first, title: "Final headcount sent to the host", tone: "ok" });

  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export type Attention = { key: string; tone: "warn" | "info"; title: string; detail: string };

/** What needs a person's eyes, from the current state only. */
export function buildAttention(snap: ControlSnapshot, now: Date): Attention[] {
  const ev = snap.event;
  if (!ev) return [];
  const out: Attention[] = [];
  const open = ev.status === "RUNNING" && new Date(ev.window_closes_at) > now;

  const unclear = snap.guests.filter((g) => g.status === "CLARIFYING");
  if (unclear.length) {
    out.push({ key: "clarifying", tone: "info", title: `${plural(unclear.length, "guest")} asked to clarify`, detail: "One clarifying email sent. If still unclear, they are declined." });
  }
  const vipWaiting = snap.guests.filter((g) => g.vip && (g.status === "INVITED" || g.status === "CLARIFYING"));
  if (vipWaiting.length && open) {
    out.push({ key: "vip", tone: "warn", title: `${plural(vipWaiting.length, "VIP")} still to reply`, detail: vipWaiting.map((g) => g.name).join(", ") });
  }
  const silentVip = snap.guests.filter((g) => g.vip && g.status === "NO_REPLY");
  if (silentVip.length) {
    out.push({ key: "silent-vip", tone: "warn", title: `${plural(silentVip.length, "VIP")} never replied`, detail: `Not counted. The host decides. ${silentVip.map((g) => g.name).join(", ")}` });
  }
  const bounces = snap.messages.filter((m) => m.kind === "BOUNCE");
  if (bounces.length) {
    out.push({ key: "bounce", tone: "warn", title: `${plural(bounces.length, "email")} bounced`, detail: "An address may be wrong. Check the guest list." });
  }
  const unsent = snap.guests.filter((g) => !g.invited_at);
  if (unsent.length && ev.status === "RUNNING") {
    out.push({ key: "unsent", tone: "info", title: `${plural(unsent.length, "invitation")} still queued`, detail: "They go out automatically on the next check." });
  }
  const asked = snap.guests.filter((g) => g.status === "ACCEPTED").reduce((s, g) => s + 1 + g.plus_ones, 0);
  if (ev.status === "RUNNING" && asked > ev.capacity) {
    out.push({ key: "capacity", tone: "warn", title: "More seats asked for than the venue holds", detail: `${asked} asked for, ${ev.capacity} available. At close, VIPs are seated first, then by reply time, and parties that don't fit wait whole.` });
  }
  if (ev.status === "CLOSED" && !ev.final_sent) {
    out.push({ key: "final", tone: "info", title: "Final headcount is on its way", detail: "It is sent to the host on the next check." });
  }
  return out;
}
