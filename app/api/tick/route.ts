import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { realTickDeps } from "@/lib/deps";
import { runTick } from "@/lib/tickFlow";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Without the cron secret (the page's "Check replies now" button), at most one run per 30 s. */
const PUBLIC_MIN_GAP_MS = 30_000;

function hasCronSecret(req: Request): boolean {
  // Trimmed: a value pasted into a settings page often picks up a stray space or newline.
  const expected = process.env.CRON_SECRET?.trim();
  const given = req.headers.get("x-cron-secret")?.trim();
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
    if (hasCronSecret(req)) {
      // cron-job.org gives up after 30 s, but a check can take longer (Gemini). Answer at once and
      // keep working after the response; maxDuration still caps the whole run.
      after(async () => {
        const result = await runTick({ ...deps, now: () => new Date(), minGapMs: 0 });
        console.log(
          `tick ran=${result.ran} replies=${result.replies_processed} waiting=${result.waiting} ` +
            `reminders=${result.reminders_sent} closed=${result.closed.join(",")} final=${result.final_sent.join(",")} ` +
            `errors=${result.errors.length}`,
        );
      });
      return Response.json({ ok: true, accepted: true });
    }
    const result = await runTick({ ...deps, now: () => new Date(), minGapMs: PUBLIC_MIN_GAP_MS });
    return Response.json(result);
  } catch {
    return Response.json({ ok: false, ran: false, errors: ["The check failed unexpectedly. It will run again."] });
  }
}

export const GET = handle;
export const POST = handle;
