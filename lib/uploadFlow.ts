import { parseWorkbook } from "./parseWorkbook";
import { invitationEmail, uploadProblemEmail } from "./templates";
import type { Store, StoredGuest } from "./store";
import type { Mailer, UploadResult } from "./types";

export type UploadDeps = {
  /** Null when DATABASE_URL is missing. */
  store: Store | null;
  /** Null when Gmail settings are missing. */
  mailer: Mailer | null;
  now: () => Date;
  /** Stop starting new invitations after this many ms; the rest stay queued for the tick. */
  budgetMs: number;
  /** Invitations sent in parallel. */
  concurrency: number;
};

export const MSG_FLOW = {
  notConfigured: "Email sending isn't set up yet, so nothing was saved and no emails were sent.",
  saveFailed: "Could not save the event, so no emails were sent. Please try again in a minute.",
  hostTold: (to: string) => `We emailed the host (${to}) this list of problems.`,
  hostNotTold: "We could not email the host about these problems.",
  queued: (n: number) =>
    `${n} ${n === 1 ? "invitation was" : "invitations were"} not sent yet. ${
      n === 1 ? "It" : "They"
    } will be retried automatically within a few minutes.`,
};

function base(partial: Partial<UploadResult>): UploadResult {
  return { ok: false, errors: [], warnings: [], event_id: null, guests: 0, emails_sent: 0, ...partial };
}

/**
 * The whole upload: validate, then either tell the host what's wrong (guests get nothing),
 * or save the run and send invitations. Never throws.
 */
export async function handleUpload(bytes: Uint8Array, deps: UploadDeps): Promise<UploadResult> {
  const parsed = parseWorkbook(bytes);

  if (!parsed.ok || !parsed.event) {
    const result = base({ errors: parsed.errors, warnings: [...parsed.warnings], event_id: parsed.reportTo.event_id });
    const host = parsed.reportTo.host_email;
    if (host && deps.mailer) {
      const email = uploadProblemEmail(parsed.reportTo.event_id, parsed.errors);
      try {
        const { messageId, rfcMessageId } = await deps.mailer.send({ to: host, ...email });
        result.warnings.push(MSG_FLOW.hostTold(host));
        await deps.store
          ?.logOutgoing({
            eventPk: null,
            guestPk: null,
            kind: "UPLOAD_PROBLEM",
            to: host,
            ...email,
            messageId,
            rfcMessageId,
          })
          .catch(() => {});
      } catch {
        result.warnings.push(MSG_FLOW.hostNotTold);
      }
    }
    return result;
  }

  const { event, guests } = parsed;
  if (!deps.store || !deps.mailer) {
    return base({ errors: [MSG_FLOW.notConfigured], warnings: parsed.warnings, event_id: event.event_id });
  }
  const { store, mailer } = deps;

  const t0 = deps.now();
  const replyBy = new Date(t0.getTime() + event.rsvp_window_minutes * 60_000);
  let saved: { eventPk: number; guests: StoredGuest[] };
  try {
    saved = await store.createRun(event, guests, t0, { extras: parsed.extras, venue: parsed.venue });
  } catch {
    return base({ errors: [MSG_FLOW.saveFailed], warnings: parsed.warnings, event_id: event.event_id });
  }

  const started = deps.now().getTime();
  const queue = [...saved.guests];
  let sent = 0;

  async function worker() {
    while (queue.length > 0 && deps.now().getTime() - started < deps.budgetMs) {
      const g = queue.shift()!;
      const email = invitationEmail(event, g, replyBy);
      try {
        const { messageId, rfcMessageId } = await mailer.send({ to: g.email, ...email });
        sent++;
        await store
          .recordInviteSent(g.pk, deps.now(), {
            eventPk: saved.eventPk,
            guestPk: g.pk,
            kind: "INVITATION",
            to: g.email,
            ...email,
            messageId,
            rfcMessageId,
          })
          .catch(() => {});
      } catch {
        // Not marked as sent: the tick retries it.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, deps.concurrency) }, worker));

  const warnings = [...parsed.warnings];
  const pending = guests.length - sent;
  if (pending > 0) warnings.push(MSG_FLOW.queued(pending));

  return base({ ok: true, event_id: event.event_id, guests: guests.length, emails_sent: sent, warnings });
}
