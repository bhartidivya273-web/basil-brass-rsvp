import { neonStore } from "@/lib/neonStore";
import { buildAttention, buildTimeline, type ControlSnapshot } from "@/lib/controlRoom";

export const dynamic = "force-dynamic";

/**
 * The control room's data: guest register, message log, timeline and attention items for the
 * newest event. Public page: IDs and names, never email addresses, reply text or email bodies.
 * Never a 500.
 */
export async function GET(): Promise<Response> {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    return Response.json({ ok: false, error: "Database not configured.", event: null, guests: [], messages: [], timeline: [], attention: [] });
  }
  try {
    const snap: ControlSnapshot = await neonStore(url).controlRoom();
    const now = new Date();
    return Response.json({ ok: true, ...snap, timeline: buildTimeline(snap, now), attention: buildAttention(snap, now) });
  } catch {
    return Response.json({ ok: false, error: "Could not read the event right now.", event: null, guests: [], messages: [], timeline: [], attention: [] });
  }
}
