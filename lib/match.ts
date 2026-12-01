/** A running event as reply matching sees it. Pass runs newest first. */
export type RunForMatching = {
  eventPk: number;
  event_id: string;
  guests: { pk: number; email: string }[];
};

/** "Neha <Neha@X.com>" → "neha@x.com" */
export function parseAddress(from: string): string {
  const m = /<([^>]+)>/.exec(from);
  return (m ? m[1] : from).trim().toLowerCase();
}

export function isBounce(from: string): boolean {
  return /mailer-daemon|postmaster/i.test(from);
}

function findIn(run: RunForMatching, address: string) {
  const g = run.guests.find((x) => x.email.trim().toLowerCase() === address);
  return g ? { eventPk: run.eventPk, guestPk: g.pk } : null;
}

/**
 * First, the email the reply answers (In-Reply-To / References), if it was one of ours to a guest.
 * Then spec 6.8: the [EV-xx] tag in the subject picks the event; the sender's address must be on that
 * event's list. Without a usable tag, fall back to the sender's address (newest event first).
 * A sender on no list matches nothing.
 */
export function matchReplyToGuest(
  subject: string,
  fromHeader: string,
  runs: RunForMatching[],
  refs: { references: string[]; toGuest: Map<string, number> } = { references: [], toGuest: new Map() },
): { eventPk: number; guestPk: number } | null {
  // 1. The reply quotes the Message-ID of an email we sent to exactly one guest. This works even
  //    when the reply comes from a different address (e.g. Gmail plus-addressing, a forwarded reply).
  for (const ref of refs.references) {
    const guestPk = refs.toGuest.get(ref);
    if (guestPk === undefined) continue;
    const run = runs.find((r) => r.guests.some((g) => g.pk === guestPk));
    if (run) return { eventPk: run.eventPk, guestPk };
  }
  const address = parseAddress(fromHeader);
  const tags = [...subject.matchAll(/\[([^\]\s]+)\]/g)].map((m) => m[1].toLowerCase());
  for (const tag of tags) {
    for (const run of runs) {
      if (run.event_id.toLowerCase() !== tag) continue;
      const hit = findIn(run, address);
      if (hit) return hit;
    }
  }
  for (const run of runs) {
    const hit = findIn(run, address);
    if (hit) return hit;
  }
  return null;
}
