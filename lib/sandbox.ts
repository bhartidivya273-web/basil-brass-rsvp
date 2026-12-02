import { seatingOrder } from "./allocate";
import { computeClose } from "./close";
import { decide, type Decision, type GuestStatus } from "./decide";
import { buildFinalHeadcount } from "./headcount";
import { normaliseInterpretation, type Interpretation } from "./interpretation";
import { computeMetrics, reconcile, type EventMetrics, type Reconciliation } from "./metrics";
import { isOptOut } from "./optOut";
import { readReply, type Highlight, type ReadResult } from "./sandboxReader";
import { clarificationEmail, confirmationEmail, escalationEmail, invitationEmail, reminderEmail, subjectTag, waitlistEmail } from "./templates";
import type { DemoReply, Venue } from "./venue";

/**
 * The sandbox: a complete, isolated rehearsal of an event that runs on a simulated clock.
 * The same rule code as the live app decides everything (decide(), computeClose(), the reminder
 * and clarification limits). Only the reader differs: lib/sandboxReader.ts is a rule-based
 * stand-in for the AI, and every screen that shows it says so. Nothing here touches a database,
 * an inbox or an email service.
 */

export type SandboxGuestDef = { guest_id: string; name: string; vip: boolean; preferred_table_id?: string | null; group_label?: string | null };

export type SandboxConfig = {
  event: {
    event_id: string;
    event_name: string;
    venue_capacity: number;
    reminder_gap_minutes: number;
    rsvp_window_minutes: number;
    venue_name?: string | null;
    event_type?: string | null;
    event_start_local?: string | null;
    timezone?: string | null;
  };
  guests: SandboxGuestDef[];
  replies: DemoReply[];
  venue: Venue | null;
};

export type ReplyRecord = {
  at_min: number;
  text: string;
  optOutDetected: boolean;
  /** What the (stand-in) reader found; null when code handled it first or the reply was ignored. */
  read: ReadResult | null;
  interpretation: Interpretation | null;
  decision: Decision;
  /** Plain-language account of what the rules decided and why. */
  explanation: string;
  ignored: "late" | "final" | null;
  highlights: Highlight[];
};

export type SandboxGuest = SandboxGuestDef & {
  status: string;
  plus_ones: number;
  seats: number;
  dietary: { guest: string[]; plus_ones: string[][] };
  dietary_other: string[];
  opted_out: boolean;
  escalated: boolean;
  reminders_sent: number;
  clarifications_sent: number;
  invited_at_min: number;
  last_email_at_min: number;
  replied_at_min: number | null;
  /** Order of the accepting reply among all accepting replies (1 = first). */
  reply_rank: number | null;
  replies: ReplyRecord[];
  /** Why the guest ended where they did, in plain words (after close). */
  outcome_reason: string | null;
};

export type SandboxMessage = {
  id: number;
  direction: "IN" | "OUT";
  kind: string;
  guest_id: string | null;
  subject: string;
  body: string;
  at_min: number;
  /** Whether the rules used it. Sandbox emails are never actually sent. */
  state: "simulated" | "received" | "ignored";
  note?: string;
};

export type AllocationStep = {
  guest_id: string;
  name: string;
  size: number;
  vip: boolean;
  outcome: "attending" | "waitlisted";
  seats_before: number;
  seats_after: number;
};

export type Milestone = { key: string; label: string; at_min: number; state: "done" | "in_progress" | "scheduled"; detail?: string };

export type SandboxState = {
  config: SandboxConfig;
  base: Date;
  minute: number;
  closed: boolean;
  windowMinutes: number;
  guests: SandboxGuest[];
  messages: SandboxMessage[];
  metrics: EventMetrics;
  allocation: AllocationStep[];
  milestones: Milestone[];
  nextAction: string | null;
  reconciliation: Reconciliation[];
  /** The exact plain-text host email (subject and body), only once the event has closed. */
  hostEmail: { subject: string; body: string } | null;
  escalations: { guest_id: string; subject: string }[];
  /** The last minute at which anything happens, so the UI knows where the demo ends. */
  endMinute: number;
};

const T0 = new Date("2026-12-02T09:00:00Z");
const MAX_REMINDERS = 2;

type Work = SandboxGuest & { acceptedAt: number | null };

function explainReply(r: { decision: Decision; optOut: boolean; text: string }, g: { vip: boolean; clarifications_sent: number }): string {
  const d = r.decision;
  if (d.action === "ignore") {
    return d.reason === "late" ? "Ignored: it arrived after the RSVP window closed, so it cannot change the headcount." : "Ignored: this guest's answer was already final.";
  }
  if (d.action === "needs_label") return "Waiting to be read.";
  if (d.opted_out) return "Asked not to be contacted. Marked declined; this guest is never emailed again.";
  if (d.status === "ACCEPTED") {
    const n = 1 + d.plus_ones;
    return `Accepted as a party of ${n}. Seats are given out when the window closes${g.vip ? ", and VIP parties are considered first" : ", in order of reply time"}.`;
  }
  if (d.status === "CLARIFYING") return "The reply was unclear. One clarifying email is sent, and this is the only one this guest will get.";
  return d.opted_out ? "Declined." : g.clarifications_sent > 0 ? "Still unclear after the one clarifying email, so the guest is counted as declined." : "Declined. This guest is not emailed again.";
}

export function runSandbox(config: SandboxConfig, minute: number, base: Date = T0): SandboxState {
  const at = (min: number) => new Date(base.getTime() + min * 60_000);
  const { event } = config;
  const W = event.rsvp_window_minutes;
  const gap = event.reminder_gap_minutes;
  const ev = { event_id: event.event_id, event_name: event.event_name };
  const windowCloses = at(W);

  const guests: Work[] = config.guests.map((g) => ({
    ...g,
    preferred_table_id: g.preferred_table_id ?? null,
    group_label: g.group_label ?? null,
    status: "INVITED",
    plus_ones: 0,
    seats: 0,
    dietary: { guest: [], plus_ones: [] },
    dietary_other: [],
    opted_out: false,
    escalated: false,
    reminders_sent: 0,
    clarifications_sent: 0,
    invited_at_min: 0,
    last_email_at_min: 0,
    replied_at_min: null,
    reply_rank: null,
    replies: [],
    outcome_reason: null,
    acceptedAt: null,
  }));
  const byId = new Map(guests.map((g) => [g.guest_id, g]));

  let mid = 0;
  const messages: SandboxMessage[] = [];
  const push = (m: Omit<SandboxMessage, "id">) => messages.push({ ...m, id: ++mid });

  guests.forEach((g, i) => {
    const mail = invitationEmail(ev, g, windowCloses);
    push({ direction: "OUT", kind: "INVITATION", guest_id: g.guest_id, subject: mail.subject, body: mail.text, at_min: i * 0.05, state: "simulated" });
  });

  // Everything that happens before close, in order: replies first, then the reminder tick at the same minute.
  type Item = { at: number; order: number; reply?: DemoReply; reminder?: number };
  const items: Item[] = [];
  config.replies.forEach((r, i) => {
    if (r.minutes_after_first_email <= minute && byId.has(r.guest_id)) items.push({ at: r.minutes_after_first_email, order: 0 + i / 1000, reply: r });
  });
  for (let k = 1; k <= MAX_REMINDERS; k++) {
    const t = gap * k;
    if (t < W && t <= minute) items.push({ at: t, order: 1, reminder: k });
  }
  items.sort((a, b) => a.at - b.at || a.order - b.order);

  let accepts = 0;
  for (const it of items) {
    if (it.reminder) {
      for (const g of guests) {
        if (g.status === "INVITED" && g.reminders_sent < MAX_REMINDERS && it.at - g.last_email_at_min >= gap - 1e-9) {
          const mail = reminderEmail(ev, g, windowCloses);
          g.reminders_sent++;
          g.last_email_at_min = it.at;
          push({ direction: "OUT", kind: "REMINDER", guest_id: g.guest_id, subject: mail.subject, body: mail.text, at_min: it.at, state: "simulated" });
        }
      }
      continue;
    }
    const r = it.reply!;
    const g = byId.get(r.guest_id)!;
    const received = at(r.minutes_after_first_email);
    const optOut = isOptOut(r.reply_text);
    const facts = { receivedAt: received, windowClosesAt: windowCloses, now: received, optOut };
    const state = { status: g.status as GuestStatus, clarifications_sent: g.clarifications_sent };
    let decision = decide(state, facts, null);
    let read: ReadResult | null = null;
    let interpretation: Interpretation | null = null;
    if (decision.action === "needs_label") {
      read = readReply(r.reply_text);
      interpretation = normaliseInterpretation(read.raw);
      decision = decide(state, facts, interpretation);
    }
    const ignored = decision.action === "ignore" ? decision.reason : null;
    const explanation = explainReply({ decision, optOut, text: r.reply_text }, g);
    const highlights = optOut ? [] : (read?.highlights ?? []);
    g.replies.push({ at_min: r.minutes_after_first_email, text: r.reply_text, optOutDetected: optOut && decision.action === "update", read, interpretation, decision, explanation, ignored, highlights });

    const subject = `Re: ${subjectTag(event.event_id)} ${event.event_name}`;
    if (decision.action === "ignore") {
      push({ direction: "IN", kind: decision.reason === "late" ? "LATE" : "AFTER_FINAL", guest_id: g.guest_id, subject, body: r.reply_text, at_min: r.minutes_after_first_email, state: "ignored", note: explanation });
      continue;
    }
    if (decision.action !== "update") continue;
    push({ direction: "IN", kind: "REPLY", guest_id: g.guest_id, subject, body: r.reply_text, at_min: r.minutes_after_first_email, state: "received" });
    g.status = decision.status;
    g.opted_out = g.opted_out || decision.opted_out;
    if (decision.status === "ACCEPTED") {
      g.plus_ones = decision.plus_ones;
      g.dietary = decision.dietary;
      g.dietary_other = decision.dietary_other;
      g.replied_at_min = r.minutes_after_first_email;
      g.acceptedAt = r.minutes_after_first_email;
      g.reply_rank = ++accepts;
    } else {
      g.plus_ones = 0;
      g.dietary = { guest: [], plus_ones: [] };
      g.replied_at_min = r.minutes_after_first_email;
    }
    if (decision.send === "CLARIFICATION") {
      const mail = clarificationEmail(ev, g, windowCloses);
      g.clarifications_sent = decision.clarifications_sent;
      g.last_email_at_min = r.minutes_after_first_email + 0.5;
      push({ direction: "OUT", kind: "CLARIFICATION", guest_id: g.guest_id, subject: mail.subject, body: mail.text, at_min: r.minutes_after_first_email + 0.5, state: "simulated" });
    }
  }

  // The window closes: the original case's rules give out seats.
  const closed = minute >= W;
  const allocation: AllocationStep[] = [];
  let hostEmail: SandboxState["hostEmail"] = null;
  const escalations: SandboxState["escalations"] = [];
  const maxRank = guests.length;
  if (closed) {
    const close = computeClose(
      guests.map((g, i) => ({
        pk: i,
        vip: g.vip,
        status: g.status as GuestStatus,
        plus_ones: g.plus_ones,
        replied_at: g.acceptedAt === null ? null : at(g.acceptedAt),
        position: i,
      })),
      event.venue_capacity,
    );
    close.outcomes.forEach((o) => {
      const g = guests[o.pk];
      g.status = o.status;
      g.seats = o.seats;
      g.escalated = o.escalate;
    });

    // The allocation walk, for display: the same order allocate() uses, with the outcomes computeClose decided.
    const ordered = seatingOrder(
      guests
        .map((g, i) => ({ g, i }))
        .filter(({ g }) => g.status === "ATTENDING" || g.status === "WAITLISTED")
        .map(({ g, i }) => ({ g, vip: g.vip, replied_at: at(g.acceptedAt ?? 0), position: i })),
    );
    let used = 0;
    for (const { g } of ordered) {
      const size = 1 + g.plus_ones;
      const attending = g.status === "ATTENDING";
      allocation.push({ guest_id: g.guest_id, name: g.name, size, vip: g.vip, outcome: attending ? "attending" : "waitlisted", seats_before: used, seats_after: attending ? used + size : used });
      if (attending) used += size;
    }

    for (const g of guests) {
      const step = allocation.find((s) => s.guest_id === g.guest_id);
      if (g.status === "ATTENDING" && step) {
        g.outcome_reason = `Seated as a party of ${step.size}${g.vip ? ". VIP parties are allocated first" : `, in reply order (reply ${g.reply_rank} of ${accepts})`}. ${step.seats_after} of ${event.venue_capacity} seats used.`;
      } else if (g.status === "WAITLISTED" && step) {
        g.outcome_reason = `A party of ${step.size} did not fit: ${event.venue_capacity - step.seats_before} seat${event.venue_capacity - step.seats_before === 1 ? "" : "s"} were left. The whole party waits; it is never split.`;
      } else if (g.status === "NO_REPLY") {
        g.outcome_reason = g.vip ? "A VIP who never replied. Not counted; the host was told separately and decides." : "Never replied by the deadline. Not counted.";
      } else if (g.status === "DECLINED") {
        g.outcome_reason = g.opted_out ? "Asked not to be contacted. Declined and never emailed again." : g.clarifications_sent > 0 && !g.replies.some((r) => r.decision.action === "update" && r.decision.status === "DECLINED" && !r.decision.opted_out && r.interpretation?.intent === "decline")
            ? "Unclear after the one clarifying email, so counted as declined."
            : "Declined.";
      }
    }

    // Host and guest emails at close, in the order the brief requires: escalations first, then the final headcount.
    for (const g of guests) {
      if (!g.escalated) continue;
      const mail = escalationEmail(ev, { guest_id: g.guest_id, name: g.name, email: `${g.guest_id.toLowerCase()}@example.com` }, at(W));
      escalations.push({ guest_id: g.guest_id, subject: mail.subject });
      push({ direction: "OUT", kind: "ESCALATION", guest_id: g.guest_id, subject: mail.subject, body: mail.text, at_min: W + 0.2, state: "simulated" });
    }
    const final = buildFinalHeadcount(
      event.event_id,
      guests.map((g) => ({ guest_id: g.guest_id, status: g.status as "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY", seats: g.seats, dietary: g.dietary })),
    );
    hostEmail = { subject: final.subject, body: final.text };
    push({ direction: "OUT", kind: "FINAL_HEADCOUNT", guest_id: null, subject: final.subject, body: final.text, at_min: W + 0.5, state: "simulated" });
    for (const g of guests) {
      if (g.status === "ATTENDING") {
        const mail = confirmationEmail(ev, g, g.seats, g.dietary);
        push({ direction: "OUT", kind: "CONFIRMATION", guest_id: g.guest_id, subject: mail.subject, body: mail.text, at_min: W + 1, state: "simulated" });
      } else if (g.status === "WAITLISTED") {
        const mail = waitlistEmail(ev, g);
        push({ direction: "OUT", kind: "WAITLIST", guest_id: g.guest_id, subject: mail.subject, body: mail.text, at_min: W + 1, state: "simulated" });
      }
    }
  }
  void maxRank;

  const metrics = computeMetrics(guests, event.venue_capacity, closed);
  const reconciliation = closed ? reconcile(guests, event.venue_capacity) : [];

  const milestones: Milestone[] = [
    { key: "validated", label: "Guest list validated", at_min: -1, state: "done" },
    { key: "invited", label: "Invitations sent", at_min: 0, state: "done", detail: `${guests.length} invitations` },
    { key: "collecting", label: "Collecting replies", at_min: 0, state: closed ? "done" : "in_progress" },
  ];
  for (let k = 1; k <= MAX_REMINDERS; k++) {
    const t = gap * k;
    if (t < W) milestones.push({ key: `rem${k}`, label: `Reminder ${k} to guests who haven't replied`, at_min: t, state: minute >= t ? "done" : "scheduled" });
  }
  const sent = (k: string) => messages.some((m) => m.kind === k);
  milestones.push(
    { key: "closed", label: "RSVP window closes", at_min: W, state: closed ? "done" : "scheduled" },
    { key: "allocated", label: "Final allocation", at_min: W, state: closed ? "done" : "scheduled", detail: closed ? `${metrics.allocatedSeats} of ${event.venue_capacity} seats` : undefined },
    { key: "escalated", label: "VIP escalation to the host", at_min: W + 0.2, state: sent("ESCALATION") ? "done" : "scheduled", detail: escalations.length ? escalations.map((e) => e.guest_id).join(", ") : closed ? "None needed" : undefined },
    { key: "report", label: "Final headcount generated", at_min: W + 0.5, state: closed ? "done" : "scheduled" },
    { key: "host", label: "Host notified", at_min: W + 0.5, state: closed ? "done" : "scheduled", detail: closed ? "Simulated. Nothing was sent." : undefined },
  );

  let nextAction: string | null = null;
  if (!closed) {
    const next = [gap, gap * 2].filter((t) => t < W && t > minute)[0];
    nextAction = next !== undefined ? `Reminder to guests who haven't replied at +${next} min` : `The RSVP window closes at +${W} min`;
  }

  return {
    config,
    base,
    minute,
    closed,
    windowMinutes: W,
    guests,
    messages: messages.sort((a, b) => b.at_min - a.at_min || b.id - a.id),
    metrics,
    allocation,
    milestones,
    nextAction,
    reconciliation,
    hostEmail,
    escalations,
    endMinute: Math.max(W + 1, ...config.replies.map((r) => r.minutes_after_first_email)),
  };
}

