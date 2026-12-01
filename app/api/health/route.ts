export const dynamic = "force-dynamic";

/** Liveness check. Touches nothing else (no database, no email). */
export function GET(): Response {
  return Response.json({ ok: true });
}
