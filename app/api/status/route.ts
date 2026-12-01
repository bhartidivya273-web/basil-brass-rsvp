import { configStatus } from "@/lib/deps";
import { neonStore, type StatusSnapshot } from "@/lib/neonStore";

export const dynamic = "force-dynamic";

/**
 * Current event status for the status board, plus which settings are present
 * (true/false only, never values) and whether the database answers. Never a 500.
 */
export async function GET(): Promise<Response> {
  const config = configStatus();
  let database: "ok" | "not_configured" | "unreachable" = "not_configured";
  let snapshot: StatusSnapshot = { event: null, guests: [] };

  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url) {
    try {
      snapshot = await neonStore(url).latestSnapshot();
      database = "ok";
    } catch {
      database = "unreachable";
    }
  }

  return Response.json({
    ok: true,
    config,
    database,
    event: snapshot.event,
    lines: snapshot.guests.map((g) => `${g.guest_id} | ${g.status} | ${g.seats}`),
    guests: snapshot.guests,
  });
}
