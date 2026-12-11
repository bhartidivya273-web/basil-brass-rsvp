import { seatingOrder } from "./allocate";
import { computeMetrics, reconcile, type EventMetrics, type Reconciliation } from "./metrics";
import { generateIllustrativeVenue, placeParties, type SeatingPlan } from "./seating";
import type { AllocationStep, Milestone, ReplyRecord, SandboxState } from "./sandbox";
import type { Venue } from "./venue";

/**
 * The one shape every screen reads, whether the data is a live event or the sandbox. Screens
 * never know which: they show the same numbers from the same definitions (lib/metrics.ts).
 */

export type ViewGuest = {
  guest_id: string;
  name: string;
  vip: boolean;
  status: string;
  plus_ones: number;
  seats: number;
  dietary: { guest: string[]; plus_ones: string[][] };
  opted_out: boolean;
  escalated: boolean;
  reminders_sent: number;
  clarifications_sent: number;
  invited_at: string | null;
  last_email_at: string | null;
  replied_at: string | null;
  preferred_table_id: string | null;
  group_label: string | null;
  /** Sandbox only: the replies, what the reader found and what the rules decided. */
  replies?: ReplyRecord[];
  outcome_reason?: string | null;
  reply_rank?: number | null;
};

export type ViewMessage = {
  id: number;
  direction: "IN" | "OUT";
  kind: string;
  guest_id: string | null;
  subject: string | null;
  /** The email text. Null on live events: the public workspace never shows reply or email text. */
  body: string | null;
  at: string;
  state: "simulated" | "received" | "ignored" | "sent";
  note?: string;
};

export type ViewMilestone = { key: string; label: string; at: string | null; state: "done" | "in_progress" | "scheduled"; detail?: string };

export type Attention = { key: string; tone: "warn" | "info"; title: string; detail: string; filter?: string };

export type EventView = {
  mode: "live" | "sandbox";
  event: {
    event_id: string;
    name: string;
    capacity: number;
    closed: boolean;
    finalSent: boolean;
    venue_name: string | null;
    event_type: string | null;
    event_start_local: string | null;
    timezone: string | null;
    t0: string | null;
    closes_at: string;
    reminder_gap_minutes: number;
    rsvp_window_minutes: number;
  };
  guests: ViewGuest[];
  messages: ViewMessage[];
  metrics: EventMetrics;
  milestones: ViewMilestone[];
  nextAction: string | null;
  attention: Attention[];
  allocation: AllocationStep[];
  reconciliation: Reconciliation[];
  hostEmail: { subject: string; body: string } | null;
  escalations: { guest_id: string; subject: string }[];
  venue: Venue;
  /** True when the layout was generated for the preview, not supplied by the host. */
  illustrative: boolean;
  /** Where attending people sit (after close). Null before close. */
  plan: SeatingPlan | null;
  /** Sandbox clock. */
  minute?: number;
  endMinute?: number;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function allocationFromGuests(guests: ViewGuest[], capacity: number): AllocationStep[] {
  const ordered = seatingOrder(
    guests
      .map((g, i) => ({ g, vip: g.vip, replied_at: new Date(g.replied_at ?? 0), position: i }))
      .filter(({ g }) => g.status === "ATTENDING" || g.status === "WAITLISTED"),
  );
  let used = 0;
  return ordered.map(({ g }) => {
    const size = 1 + g.plus_ones;
    const attending = g.status === "ATTENDING";
    const step: AllocationStep = { guest_id: g.guest_id, name: g.name, size, vip: g.vip, outcome: attending ? "attending" : "waitlisted", seats_before: used, seats_after: attending ? used + size : used };
    if (attending) used += size;
    return step;
  });
}

export function placeAttending(guests: ViewGuest[], allocation: AllocationStep[], venue: Venue): SeatingPlan {
  const by = new Map(guests.map((g) => [g.guest_id, g]));
  return placeParties(
    allocation
      .filter((a) => a.outcome === "attending")
      .map((a) => ({ guest_id: a.guest_id, name: a.name, vip: a.vip, size: a.size, preferred_table_id: by.get(a.guest_id)?.preferred_table_id ?? null })),
    venue,
  );
}

/** Exceptions first, by business importance. Everything is computed from the data. */
export function deriveAttention(v: Pick<EventView, "guests" | "metrics" | "event" | "messages" | "plan">, now: Date): Attention[] {
  const m = v.metrics;
  const out: Attention[] = [];
  const open = !v.event.closed;
  if (open && m.vipAwaiting > 0) {
    const names = v.guests.filter((g) => g.vip && (g.status === "INVITED" || g.status === "CLARIFYING")).map((g) => g.name);
    out.push({ key: "vip", tone: "warn", title: `${plural(m.vipAwaiting, "VIP")} still to reply`, detail: names.join(", "), filter: "vip-awaiting" });
  }
  if (!open && m.vipNoReply > 0) {
    out.push({ key: "vip-silent", tone: "warn", title: `${plural(m.vipNoReply, "VIP")} never replied`, detail: "Not counted. The host was told separately and decides whether to hold a seat.", filter: "no-reply" });
  }
  if (open && m.excessDemand > 0) {
    out.push({ key: "capacity", tone: "warn", title: `Demand exceeds capacity by ${plural(m.excessDemand, "seat")}`, detail: `${m.requestedSeats} seats requested for ${m.capacity}. At close, VIP parties are seated first, then by reply time; a party that doesn't fit waits whole.`, filter: "positive" });
  }
  if (!open && m.waitlistedParties > 0) {
    out.push({ key: "waitlist", tone: "info", title: `${plural(m.waitlistedParties, "party", "parties")} waitlisted`, detail: `${plural(m.waitlistedSeats, "seat")} requested that the venue could not hold. They were told clearly they have no seat.`, filter: "waitlisted" });
  }
  if (v.plan && v.plan.exceptions.length > 0) {
    out.push({ key: "placement", tone: "warn", title: `${plural(v.plan.exceptions.length, "seating placement exception")}`, detail: v.plan.exceptions.map((e) => e.detail).join(" "), filter: "attending" });
  }
  if (open && m.clarifying > 0) {
    out.push({ key: "clarifying", tone: "info", title: `${plural(m.clarifying, "guest")} asked to clarify`, detail: "One clarifying email was sent. If the reply is still unclear, the guest is counted as declined.", filter: "clarifying" });
  }
  const bounces = v.messages.filter((x) => x.kind === "BOUNCE");
  if (bounces.length) out.push({ key: "bounce", tone: "warn", title: `${plural(bounces.length, "email")} bounced`, detail: "An address may be wrong. Check the guest list.", filter: "all" });
  const queued = v.guests.filter((g) => !g.invited_at);
  if (open && queued.length) out.push({ key: "queued", tone: "info", title: `${plural(queued.length, "invitation")} still queued`, detail: "They go out automatically on the next check." });
  if (open) {
    const left = new Date(v.event.closes_at).getTime() - now.getTime();
    if (left > 0 && left <= 10 * 60_000) out.push({ key: "closing", tone: "info", title: "The RSVP window closes soon", detail: `In about ${Math.max(1, Math.ceil(left / 60_000))} min, seats are given out and the final headcount is sent.` });
  }
  const positive = v.guests.filter((g) => ["ACCEPTED", "ATTENDING"].includes(g.status));
  const missing = positive.reduce((s, g) => {
    const people = 1 + g.plus_ones;
    let n = 0;
    for (let i = 0; i < people; i++) if ((i === 0 ? g.dietary.guest : (g.dietary.plus_ones[i - 1] ?? [])).length === 0) n++;
    return s + n;
  }, 0);
  if (positive.length > 0 && missing > 0) {
    out.push({ key: "diet", tone: "info", title: `${plural(missing, "person", "people")} with no dietary information`, detail: "Replies did not mention a requirement, so these are shown as “none stated”, not “no requirement”.", filter: "all" });
  }
  return out.sort((a, b) => Number(a.tone === "info") - Number(b.tone === "info"));
}

/** The sandbox, as the screens read it. */
export function sandboxToView(s: SandboxState): EventView {
  const iso = (min: number) => new Date(s.base.getTime() + min * 60_000).toISOString();
  const cfg = s.config;
  const venue = cfg.venue ?? generateIllustrativeVenue(cfg.event.venue_capacity);
  const guests: ViewGuest[] = s.guests.map((g) => ({
    guest_id: g.guest_id,
    name: g.name,
    vip: g.vip,
    status: g.status,
    plus_ones: g.plus_ones,
    seats: g.seats,
    dietary: g.dietary,
    opted_out: g.opted_out,
    escalated: g.escalated,
    reminders_sent: g.reminders_sent,
    clarifications_sent: g.clarifications_sent,
    invited_at: iso(g.invited_at_min),
    last_email_at: iso(g.last_email_at_min),
    replied_at: g.replied_at_min === null ? null : iso(g.replied_at_min),
    preferred_table_id: g.preferred_table_id ?? null,
    group_label: g.group_label ?? null,
    replies: g.replies,
    outcome_reason: g.outcome_reason,
    reply_rank: g.reply_rank,
  }));
  const messages: ViewMessage[] = s.messages.map((m) => ({ id: m.id, direction: m.direction, kind: m.kind, guest_id: m.guest_id, subject: m.subject, body: m.body, at: iso(m.at_min), state: m.state, note: m.note }));
  const plan = s.closed ? placeAttending(guests, s.allocation, venue) : null;
  const base = {
    guests,
    messages,
    metrics: s.metrics,
    event: {
      event_id: cfg.event.event_id,
      name: cfg.event.event_name,
      capacity: cfg.event.venue_capacity,
      closed: s.closed,
      finalSent: s.closed,
      venue_name: cfg.event.venue_name ?? venue.name,
      event_type: cfg.event.event_type ?? null,
      event_start_local: cfg.event.event_start_local ?? null,
      timezone: cfg.event.timezone ?? null,
      t0: iso(0),
      closes_at: iso(s.windowMinutes),
      reminder_gap_minutes: cfg.event.reminder_gap_minutes,
      rsvp_window_minutes: cfg.event.rsvp_window_minutes,
    },
    plan,
  };
  const reconciliation: Reconciliation[] = s.closed
    ? [...reconcile(s.guests, cfg.event.venue_capacity, { tableLoad: plan?.tables.map((t) => ({ table_id: t.table_id, capacity: t.capacity, occupied: t.occupied })) })]
    : [];
  const milestones: ViewMilestone[] = s.milestones.map((m: Milestone) => ({ key: m.key, label: m.label, at: m.at_min < 0 ? null : iso(m.at_min), state: m.state, detail: m.detail }));
  return {
    mode: "sandbox",
    ...base,
    milestones,
    nextAction: s.nextAction,
    attention: deriveAttention(base, new Date(iso(s.minute))),
    allocation: s.allocation,
    reconciliation,
    hostEmail: s.hostEmail,
    escalations: s.escalations,
    venue,
    illustrative: !cfg.venue,
    minute: s.minute,
    endMinute: s.endMinute,
  };
}

export { computeMetrics };

import { buildFinalHeadcount } from "./headcount";
import type { ControlSnapshot } from "./controlRoom";

/** A live event, as the screens read it. Reply and email text are never part of it. */
export function liveToView(control: ControlSnapshot, now: Date = new Date()): EventView | null {
  const ev = control.event;
  if (!ev) return null;
  const closed = ev.status === "CLOSED";
  const venue = ev.details?.venue ?? generateIllustrativeVenue(ev.capacity);
  const extras = ev.details?.extras;
  const guests: ViewGuest[] = control.guests.map((g) => ({
    guest_id: g.guest_id,
    name: g.name,
    vip: g.vip,
    status: g.status,
    plus_ones: g.plus_ones,
    seats: g.seats,
    dietary: g.dietary,
    opted_out: g.opted_out,
    escalated: g.escalated,
    reminders_sent: g.reminders_sent,
    clarifications_sent: g.clarifications_sent,
    invited_at: g.invited_at,
    last_email_at: g.last_email_at,
    replied_at: g.replied_at,
    preferred_table_id: g.preferred_table_id,
    group_label: g.group_label,
  }));
  const messages: ViewMessage[] = control.messages
    .map((m) => ({ id: m.id, direction: m.direction, kind: m.kind, guest_id: m.guest_id, subject: m.subject, body: m.body ?? null, at: m.at, state: (m.direction === "OUT" ? "sent" : m.kind === "LATE" || m.kind === "AFTER_FINAL" ? "ignored" : "received") as ViewMessage["state"] }));
  const metrics = computeMetrics(guests, ev.capacity, closed);
  const allocation = closed ? allocationFromGuests(guests, ev.capacity) : [];
  const plan = closed ? placeAttending(guests, allocation, venue) : null;
  const sent = (k: string) => messages.some((m) => m.kind === k);
  const t0 = new Date(ev.t0);
  const gapMs = ev.reminder_gap_minutes * 60_000;
  const closes = new Date(ev.window_closes_at);
  const firstOf = (k: string) => messages.filter((m) => m.kind === k).map((m) => m.at).sort()[0] ?? null;
  const milestones: ViewMilestone[] = [
    { key: "validated", label: "Guest list validated", at: ev.t0, state: "done" },
    { key: "invited", label: "Invitations sent", at: firstOf("INVITATION"), state: guests.every((g) => g.invited_at) ? "done" : "in_progress", detail: `${guests.filter((g) => g.invited_at).length} of ${guests.length}` },
    { key: "collecting", label: "Collecting replies", at: ev.t0, state: closed ? "done" : "in_progress" },
  ];
  for (let k = 1; k <= 2; k++) {
    const due = new Date(t0.getTime() + gapMs * k);
    if (due < closes) milestones.push({ key: `rem${k}`, label: `Reminder ${k} to guests who haven't replied`, at: due.toISOString(), state: now >= due ? "done" : "scheduled" });
  }
  milestones.push(
    { key: "closed", label: "RSVP window closes", at: ev.window_closes_at, state: closed ? "done" : "scheduled" },
    { key: "allocated", label: "Final allocation", at: closed ? ev.window_closes_at : null, state: closed ? "done" : "scheduled", detail: closed ? `${metrics.allocatedSeats} of ${ev.capacity} seats` : undefined },
    { key: "escalated", label: "VIP escalation to the host", at: firstOf("ESCALATION"), state: sent("ESCALATION") ? "done" : "scheduled", detail: closed && !sent("ESCALATION") ? "None needed" : undefined },
    { key: "report", label: "Final headcount generated", at: firstOf("FINAL_HEADCOUNT"), state: sent("FINAL_HEADCOUNT") ? "done" : "scheduled" },
    { key: "host", label: "Host notified", at: firstOf("FINAL_HEADCOUNT"), state: ev.final_sent ? "done" : "scheduled" },
  );
  let nextAction: string | null = null;
  if (!closed) {
    const next = [1, 2].map((k) => new Date(t0.getTime() + gapMs * k)).find((d) => d > now && d < closes);
    nextAction = next ? `Next reminder to guests who haven't replied at ${next.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST` : `The RSVP window closes at ${closes.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST`;
  }
  const FINAL = ["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"];
  const hostEmail = closed && guests.every((g) => FINAL.includes(g.status))
    ? (() => {
        const b = buildFinalHeadcount(ev.event_id, guests.map((g) => ({ guest_id: g.guest_id, status: g.status as "ATTENDING", seats: g.seats, dietary: g.dietary })));
        return { subject: b.subject, body: b.text };
      })()
    : null;
  const base = { guests, messages, metrics, plan, event: { closed } } as unknown as Pick<EventView, "guests" | "metrics" | "event" | "messages" | "plan">;
  const event: EventView["event"] = {
    event_id: ev.event_id,
    name: ev.name,
    capacity: ev.capacity,
    closed,
    finalSent: ev.final_sent,
    venue_name: extras?.venue_name ?? venue.name,
    event_type: extras?.event_type ?? null,
    event_start_local: extras?.event_start_local ?? null,
    timezone: extras?.timezone ?? null,
    t0: ev.t0,
    closes_at: ev.window_closes_at,
    reminder_gap_minutes: ev.reminder_gap_minutes,
    rsvp_window_minutes: ev.rsvp_window_minutes,
  };
  return {
    mode: "live",
    event,
    guests,
    messages,
    metrics,
    milestones,
    nextAction,
    attention: deriveAttention({ ...base, event }, now),
    allocation,
    reconciliation: closed ? reconcile(guests, ev.capacity) : [],
    hostEmail,
    escalations: messages.filter((m) => m.kind === "ESCALATION").map((m) => ({ guest_id: m.guest_id ?? "", subject: m.subject ?? "" })),
    venue,
    illustrative: !ev.details?.venue,
    plan,
  };
}
