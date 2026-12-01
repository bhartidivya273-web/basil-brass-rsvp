import { timingSafeEqual } from "node:crypto";
import { realTickDeps } from "@/lib/deps";
import { runTick } from "@/lib/tickFlow";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Without the cron secret (the page's "Check replies now" button), at most one run per 30 s. */
const PUBLIC_MIN_GAP_MS = 30_000;

function hasCronSecret(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  const given = req.headers.get("x-cron-secret");
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * One loop run: retry queued invitations, read new replies, apply the rules.
 * Called every 2 minutes by cron-job.org (with x-cron-secret) and by the page's button. Never a 500.
 */
async function handle(req: Request): Promise<Response> {
  try {
    const deps = realTickDeps();
    if (!deps) {
      return Response.json({ ok: true, ran: false, skipped: "Email or database settings are missing.", errors: [] });
    }
    const result = await runTick({
      ...deps,
      now: () => new Date(),
      minGapMs: hasCronSecret(req) ? 0 : PUBLIC_MIN_GAP_MS,
    });
    return Response.json(result);
  } catch {
    return Response.json({ ok: false, ran: false, errors: ["The check failed unexpectedly. It will run again."] });
  }
}

export const GET = handle;
export const POST = handle;
