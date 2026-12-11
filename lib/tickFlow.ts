import { decide, type GuestState } from "./decide";
import { extractNewText } from "./replyText";
import { isOptOut } from "./optOut";
import { isBounce, matchReplyToGuest } from "./match";
import {
  clarificationEmail,
  confirmationEmail,
  escalationEmail,
  invitationEmail,
  reminderEmail,
  waitlistEmail,
} from "./templates";
import { computeClose, reminderDue } from "./close";
import { buildFinalHeadcount } from "./headcount";
import type { ActiveGuest, ActiveRun, OutgoingLog, SentEffect, TickStore } from "./store";
import type { Inbox, InboxMeta } from "./gmailRead";
import type { Interpreter } from "./gemini";
import type { Mailer } from "./types";

export type TickDeps = {
  store: TickStore;
  inbox: Inbox;
  mailer: Mailer;
  /** Null when GEMINI_API_KEY is missing: opt-outs still work, other replies wait. */
  interpreter: Interpreter | null;
  now: () => Date;
  /** 0 for the cron; > 0 for the public "Check replies now" button. */
  minGapMs: number;
  limits?: {
    maxReplies?: number;
    maxScan?: number;
    maxInvites?: number;
    replyBudgetMs?: number;
    concurrency?: number;
    /** No new email (reminder or close-out) starts after this many ms into the tick. */
    sendBudgetMs?: number;
  };
};

export type TickResult = {
  ok: true;
  ran: boolean;
  skipped?: string;
  invites_sent: number;
  replies_processed: number;
  replies_ignored: number;
  clarifications_sent: number;
  /** Replies seen but not yet handled (over the per-tick cap, or retrying after a failure). */
  waiting: number;
  reminders_sent: number;
  /** Reminders held back because the guest's thread already holds an unread reply. */
  reminders_skipped?: number;
  /** Event IDs closed in this tick. */
  closed: string[];
  escalations_sent: number;
  /** Event IDs whose Final headcount went out in this tick. */
  final_sent: string[];
  confirmations_sent: number;
  waitlist_sent: number;
  errors: string[];
};

/** After the window closes, wait this long for replies received before close to be handled. */
export const CLOSE_GRACE_MS = 10 * 60_000;

const LOCK_LEASE_MS = 55_000;
const LOOKBACK_MS = 5 * 60_000;

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** One run of the loop. Never throws: every failure is reported and retried next tick. */
export async function runTick(deps: TickDeps): Promise<TickResult> {
  const maxReplies = deps.limits?.maxReplies ?? 10;
  const maxScan = deps.limits?.maxScan ?? 200;
  const maxInvites = deps.limits?.maxInvites ?? 30;
  // Vercel stops the function at 60 s. Gemini can take up to 25 s, so no new reply starts after 30 s.
  const replyBudgetMs = deps.limits?.replyBudgetMs ?? 30_000;
  const startedAt = deps.now().getTime();
  const result: TickResult = {
    ok: true,
    ran: false,
    invites_sent: 0,
    replies_processed: 0,
    replies_ignored: 0,
    clarifications_sent: 0,
    waiting: 0,
    reminders_sent: 0,
    closed: [],
    escalations_sent: 0,
    final_sent: [],
    confirmations_sent: 0,
    waitlist_sent: 0,
    errors: [],
  };
  const sendDeadline = startedAt + (deps.limits?.sendBudgetMs ?? 45_000);

  let locked = false;
  try {
    locked = await deps.store.tryLock(deps.now(), LOCK_LEASE_MS, deps.minGapMs);
  } catch (e) {
    result.errors.push(`Database: ${short(e)}`);
    return result;
  }
  if (!locked) return { ...result, skipped: "Another check is running or one ran moments ago." };
  result.ran = true;

  try {
    const runs = await deps.store.activeRuns(deps.now());
    if (runs.length === 0) return result;
    await sendQueuedInvites(deps, runs, maxInvites, result);
    let pending: Candidate[] = [];
    let inboxReadable = true;
    try {
      pending = await processReplies(
        deps,
        runs,
        maxReplies,
        maxScan,
        startedAt + replyBudgetMs,
        deps.limits?.concurrency ?? 4,
        result,
      );
    } catch (e) {
      // Can't read the inbox: replies may be waiting, so nothing closes (until the grace period ends).
      result.errors.push(short(e));
      inboxReadable = false;
    }
    await sendReminders(deps, runs, sendDeadline, result);
    await closeDueRuns(deps, runs, pending, inboxReadable, result);
    await sendCloseOut(deps, runs, sendDeadline, result);
  } catch (e) {
    result.errors.push(short(e));
  } finally {
    await deps.store.unlock().catch(() => {});
  }
  return result;
}

async function sendQueuedInvites(deps: TickDeps, runs: ActiveRun[], max: number, result: TickResult) {
  for (const run of runs) {
    if (run.status !== "RUNNING" || deps.now() >= run.window_closes_at) continue;
    for (const g of run.guests) {
      if (g.invite_sent_at || g.status !== "INVITED" || result.invites_sent >= max) continue;
      const email = invitationEmail({ event_id: run.event_id, event_name: run.name }, g, run.window_closes_at);
      try {
        const { messageId, rfcMessageId } = await deps.mailer.send({ to: g.email, ...email });
        result.invites_sent++;
        await deps.store.recordInviteSent(g.pk, deps.now(), {
          eventPk: run.eventPk,
          guestPk: g.pk,
          kind: "INVITATION",
          to: g.email,
          ...email,
          messageId,
          rfcMessageId,
        });
        g.invite_sent_at = deps.now();
        g.last_email_at = deps.now();
      } catch (e) {
        result.errors.push(`Invitation to ${g.guest_id}: ${short(e)}`);
      }
    }
  }
}

type Candidate = { meta: InboxMeta; run: ActiveRun; guest: ActiveGuest };

async function processReplies(
  deps: TickDeps,
  runs: ActiveRun[],
  maxReplies: number,
  maxScan: number,
  stopStartingAt: number,
  concurrency: number,
  result: TickResult,
): Promise<Candidate[]> {
  const earliest = new Date(Math.min(...runs.map((r) => r.t0.getTime())) - LOOKBACK_MS);
  const ids = await deps.inbox.listSince(earliest, maxScan);
  const known = await deps.store.knownMessageIds(ids);
  const toGuest = await deps.store.outgoingReferences(runs.map((r) => r.eventPk));
  const matching = runs.map((r) => ({
    eventPk: r.eventPk,
    event_id: r.event_id,
    guests: r.guests.map((g) => ({ pk: g.pk, email: g.email })),
  }));

  // Sort out what each new message is, from its headers only.
  const candidates: Candidate[] = [];
  for (const id of ids) {
    if (known.has(id)) continue;
    let meta: InboxMeta;
    try {
      meta = await deps.inbox.getMeta(id);
    } catch (e) {
      result.errors.push(`Reading message: ${short(e)}`);
      continue;
    }
    const seenBase = { gmailId: id, receivedAt: meta.receivedAt };
    if (meta.ours) {
      await deps.store.recordSeen({ ...seenBase, kind: "OURS" });
      continue;
    }
    if (isBounce(meta.from)) {
      await deps.store.recordSeen({ ...seenBase, kind: "BOUNCE" });
      continue;
    }
    const hit = matchReplyToGuest(meta.subject, meta.from, matching, { references: meta.references, toGuest });
    if (!hit) {
      // Not a guest of any running event: keep nothing but the id, so we never look again.
      await deps.store.recordSeen({ ...seenBase, kind: "UNKNOWN_SENDER" });
      continue;
    }
    const run = runs.find((r) => r.eventPk === hit.eventPk)!;
    const guest = run.guests.find((g) => g.pk === hit.guestPk)!;
    candidates.push({ meta, run, guest });
  }

  // Earliest replies first: reply time decides seat order.
  candidates.sort((a, b) => a.meta.receivedAt.getTime() - b.meta.receivedAt.getTime());
  const batch = candidates.slice(0, maxReplies);
  result.waiting = candidates.length - batch.length;

  // Different guests run in parallel (Gemini takes seconds per reply); one guest's replies stay in order.
  const byGuest = new Map<number, Candidate[]>();
  for (const c of batch) {
    const list = byGuest.get(c.guest.pk) ?? [];
    list.push(c);
    byGuest.set(c.guest.pk, list);
  }
  const queue = [...byGuest.values()];
  const handledIds = new Set<string>();

  async function worker() {
    for (let group = queue.shift(); group; group = queue.shift()) {
      for (let i = 0; i < group.length; i++) {
        const c = group[i];
        if (deps.now().getTime() >= stopStartingAt) {
          result.waiting += group.length - i; // out of time this run: picked up next tick
          break;
        }
        const handled = await handleReply(deps, c, result).catch((e) => {
          result.errors.push(`Reply from ${c.guest.guest_id}: ${short(e)}`);
          return false;
        });
        if (!handled) {
          // Keep this guest's later replies waiting too, so they are applied in order.
          result.waiting += group.length - i;
          break;
        }
        handledIds.add(c.meta.id);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return candidates.filter((c) => !handledIds.has(c.meta.id));
}

/** True if the reply is fully handled (applied or logged); false if it must be retried. */
async function handleReply(deps: TickDeps, c: Candidate, result: TickResult): Promise<boolean> {
  const { meta, run, guest } = c;
  const full = await deps.inbox.getFull(meta.id);
  const text = extractNewText(full.text);
  const state: GuestState = { status: guest.status, clarifications_sent: guest.clarifications_sent };
  const facts = {
    receivedAt: meta.receivedAt,
    windowClosesAt: run.window_closes_at,
    now: deps.now(),
    optOut: isOptOut(text),
  };

  let d = decide(state, facts, null);
  if (d.action === "needs_label") {
    if (!deps.interpreter) {
      result.errors.push("Gemini is not set up (GEMINI_API_KEY), so replies are waiting.");
      return false;
    }
    let label;
    try {
      label = await deps.interpreter.interpret(text, { eventName: run.name });
    } catch (e) {
      result.errors.push(`Reply from ${guest.guest_id}: ${short(e)}`);
      return false;
    }
    d = decide(state, facts, label);
  }

  if (d.action === "ignore") {
    await deps.store.recordSeen({
      gmailId: meta.id,
      kind: d.reason === "late" ? "LATE" : "AFTER_FINAL",
      receivedAt: meta.receivedAt,
      eventPk: run.eventPk,
      guestPk: guest.pk,
      from: meta.from,
      subject: meta.subject,
      body: text,
    });
    result.replies_ignored++;
    return true;
  }
  if (d.action !== "update") return false;

  // Send first: if the email fails, nothing is saved and the reply is retried next tick.
  let clarification = null;
  if (d.send === "CLARIFICATION") {
    const email = clarificationEmail({ event_id: run.event_id, event_name: run.name }, guest, run.window_closes_at);
    const { messageId, rfcMessageId } = await deps.mailer.send({ to: guest.email, ...email });
    clarification = {
      messageId,
      rfcMessageId,
      to: guest.email,
      subject: email.subject,
      text: email.text,
      at: deps.now(),
    };
    result.clarifications_sent++;
  }

  await deps.store.applyReply({
    guestPk: guest.pk,
    status: d.status,
    opted_out: d.opted_out,
    plus_ones: d.plus_ones,
    dietary: d.dietary,
    dietary_other: d.dietary_other,
    replied_at: d.replied_at,
    clarifications_sent: d.clarifications_sent,
    reply: { gmailId: meta.id, from: meta.from, subject: meta.subject, body: text, receivedAt: meta.receivedAt },
    clarification,
  });

  // Later replies from the same guest in this tick see the new state.
  guest.status = d.status;
  guest.clarifications_sent = d.clarifications_sent;
  result.replies_processed++;
  return true;
}

// ---------------------------------------------------------------------------------------------
// Step 5: reminders, closing, and the close-out emails.

async function sendAndMark(
  deps: TickDeps,
  to: string,
  email: { subject: string; text: string },
  effect: SentEffect,
  log: Omit<OutgoingLog, "to" | "subject" | "text" | "messageId">,
): Promise<void> {
  const { messageId, rfcMessageId } = await deps.mailer.send({ to, ...email });
  // Only after the send succeeded. A failed send leaves the flag unset, so the next tick retries it.
  await deps.store.markSent(effect, deps.now(), { ...log, to, ...email, messageId, rfcMessageId });
}

async function hasUnreadReply(deps: TickDeps, guestPk: number): Promise<boolean> {
  if (!deps.inbox.threadsHaveReply || !deps.store.outgoingGmailIds) return false;
  try {
    const ids = await deps.store.outgoingGmailIds(guestPk);
    return ids.length > 0 && (await deps.inbox.threadsHaveReply(ids));
  } catch {
    return false;
  }
}

async function sendReminders(deps: TickDeps, runs: ActiveRun[], deadline: number, result: TickResult) {
  for (const run of runs) {
    if (run.status !== "RUNNING") continue;
    for (const g of run.guests) {
      if (deps.now().getTime() >= deadline) return;
      if (!reminderDue(g, run.reminder_gap_minutes, run.window_closes_at, deps.now())) continue;
      // Gmail search can lag a few seconds behind a new reply, so this check may not have read it.
      // Look inside the guest's threads directly: if they replied, skip the reminder and let the
      // next check read the reply. If the look itself fails, remind as before.
      if (await hasUnreadReply(deps, g.pk)) {
        result.reminders_skipped = (result.reminders_skipped ?? 0) + 1;
        continue;
      }
      const email = reminderEmail({ event_id: run.event_id, event_name: run.name }, g, run.window_closes_at);
      try {
        await sendAndMark(deps, g.email, email, { kind: "reminder", guestPk: g.pk }, {
          eventPk: run.eventPk,
          guestPk: g.pk,
          kind: "REMINDER",
        });
        g.reminders_sent++;
        g.last_email_at = deps.now();
        result.reminders_sent++;
      } catch (e) {
        result.errors.push(`Reminder to ${g.guest_id}: ${short(e)}`);
      }
    }
  }
}

async function closeDueRuns(
  deps: TickDeps,
  runs: ActiveRun[],
  pending: Candidate[],
  inboxReadable: boolean,
  result: TickResult,
) {
  const now = deps.now().getTime();
  for (const run of runs) {
    if (run.status !== "RUNNING" || now < run.window_closes_at.getTime()) continue;
    // Replies that arrived before close but aren't handled yet must count first (up to a grace period).
    const waitingBeforeClose = pending.filter(
      (c) => c.run.eventPk === run.eventPk && c.meta.receivedAt.getTime() < run.window_closes_at.getTime(),
    ).length;
    const mustWait = waitingBeforeClose > 0 || !inboxReadable;
    if (mustWait && now < run.window_closes_at.getTime() + CLOSE_GRACE_MS) continue;

    const { outcomes } = computeClose(run.guests, run.capacity);
    try {
      const closed = await deps.store.closeRun(
        run.eventPk,
        outcomes.map((o) => ({ pk: o.pk, status: o.status, seats: o.seats })),
      );
      if (!closed) continue;
      run.status = "CLOSED";
      for (const o of outcomes) {
        const g = run.guests.find((x) => x.pk === o.pk)!;
        g.status = o.status;
        g.seats = o.seats;
      }
      result.closed.push(run.event_id);
    } catch (e) {
      result.errors.push(`Closing ${run.event_id}: ${short(e)}`);
    }
  }
}

async function sendCloseOut(deps: TickDeps, runs: ActiveRun[], deadline: number, result: TickResult) {
  for (const run of runs) {
    if (run.status !== "CLOSED") continue;
    const ev = { event_id: run.event_id, event_name: run.name };
    const base = { eventPk: run.eventPk };

    // 1. One escalation per silent VIP, before the Final headcount (spec 9.2).
    let escalationsPending = 0;
    for (const g of run.guests) {
      if (!(g.vip && g.status === "NO_REPLY" && !g.escalated)) continue;
      if (deps.now().getTime() >= deadline) {
        escalationsPending++;
        continue;
      }
      try {
        await sendAndMark(deps, run.host_email, escalationEmail(ev, g, run.window_closes_at), {
          kind: "escalation",
          guestPk: g.pk,
        }, { ...base, guestPk: g.pk, kind: "ESCALATION" });
        g.escalated = true;
        result.escalations_sent++;
      } catch (e) {
        escalationsPending++;
        result.errors.push(`Escalation for ${g.guest_id}: ${short(e)}`);
      }
    }

    // 2. The Final headcount, once, after every escalation has gone.
    if (!run.final_sent && escalationsPending === 0 && deps.now().getTime() < deadline) {
      try {
        const email = buildFinalHeadcount(
          run.event_id,
          [...run.guests]
            .sort((a, b) => a.position - b.position)
            .map((g) => ({ guest_id: g.guest_id, status: g.status as never, seats: g.seats, dietary: g.dietary })),
        );
        await sendAndMark(deps, run.host_email, email, { kind: "final", eventPk: run.eventPk }, {
          ...base,
          guestPk: null,
          kind: "FINAL_HEADCOUNT",
        });
        run.final_sent = true;
        result.final_sent.push(run.event_id);
      } catch (e) {
        result.errors.push(`Final headcount for ${run.event_id}: ${short(e)}`);
      }
    }

    // 3. Confirmation or waitlist email to each guest who accepted. Nobody else is emailed.
    for (const g of run.guests) {
      if (g.close_email_sent || (g.status !== "ATTENDING" && g.status !== "WAITLISTED")) continue;
      if (deps.now().getTime() >= deadline) return;
      const attending = g.status === "ATTENDING";
      const email = attending ? confirmationEmail(ev, g, g.seats, g.dietary) : waitlistEmail(ev, g);
      try {
        await sendAndMark(deps, g.email, email, { kind: "close_email", guestPk: g.pk }, {
          ...base,
          guestPk: g.pk,
          kind: attending ? "CONFIRMATION" : "WAITLIST",
        });
        g.close_email_sent = true;
        if (attending) result.confirmations_sent++;
        else result.waitlist_sent++;
      } catch (e) {
        result.errors.push(`${attending ? "Confirmation" : "Waitlist email"} to ${g.guest_id}: ${short(e)}`);
      }
    }
  }
}
