import { configStatus, gmailConfig } from "@/lib/deps";
import { checkSignIn, createGoogleAuth } from "@/lib/googleAuth";
import { neonStore, type StatusSnapshot } from "@/lib/neonStore";
import { hostSummary } from "@/lib/hostSummary";

export const dynamic = "force-dynamic";

/**
 * Current event status for the status board, plus which settings are present
 * (true/false only, never values), whether the database answers, and whether the
 * Google sign-in still works. Never a 500.
 */
export async function GET(): Promise<Response> {
  const config = configStatus();
  let database: "ok" | "not_configured" | "unreachable" = "not_configured";
  let snapshot: StatusSnapshot = { event: null, guests: [] };

  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  const gmail = gmailConfig();
  const [, gmail_signin] = await Promise.all([
    (async () => {
      if (!url) return;
      try {
        snapshot = await neonStore(url).latestSnapshot();
        database = "ok";
      } catch {
        database = "unreachable";
      }
    })(),
    gmail ? checkSignIn(createGoogleAuth(gmail)) : Promise.resolve("not_configured"),
  ]);

  return Response.json({
    ok: true,
    config,
    database,
    gmail_signin,
    event: snapshot.event,
    lines: snapshot.guests.map((g) => `${g.guest_id} | ${g.status} | ${g.seats}`),
    // Public page: guest IDs, statuses, party sizes and diets only; never names, emails or reply text.
    summary: snapshot.event ? hostSummary(snapshot.event.status, snapshot.event.capacity, snapshot.guests) : null,
    guests: snapshot.guests,
  });
}
