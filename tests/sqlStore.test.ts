import { describe, it, expect, beforeEach } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { sqlStore } from "@/lib/neonStore";
import type { EventInfo, GuestRow } from "@/lib/parseWorkbook";

// A real Postgres engine in memory, so the production SQL is exercised exactly as written.
let db: PGlite;
let store: ReturnType<typeof sqlStore>;
const q = async (text: string, params?: unknown[]) => (await db.query(text, params)).rows as Record<string, unknown>[];

const event: EventInfo = {
  event_id: "EV-01",
  event_name: "Annual Client Dinner",
  venue_capacity: 60,
  host_email: "host@example.com",
  reminder_gap_minutes: 1.5,
  rsvp_window_minutes: 45,
};
const guests: GuestRow[] = [
  { guest_id: "G001", name: "Neha", email: "neha@example.com", vip: true, position: 0 },
  { guest_id: "G002", name: "Arjun", email: "arjun@example.com", vip: false, position: 1 },
];
const T0 = new Date("2026-12-01T09:30:00Z");

beforeEach(async () => {
  db = new PGlite();
  store = sqlStore(q);
});

describe("sqlStore", () => {
  it("creates its schema idempotently", async () => {
    await store.ensureSchema();
    await store.ensureSchema();
    const tables = await q(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
    expect(tables.map((t) => t.tablename)).toEqual(["events", "guests", "messages", "tick_lock"]);
  });

  it("saves a run with its clock and guests in file order", async () => {
    const run = await store.createRun(event, guests, T0);
    expect(run.guests.map((g) => [g.guest_id, typeof g.pk])).toEqual([
      ["G001", "number"],
      ["G002", "number"],
    ]);
    const [ev] = await q(`SELECT * FROM events WHERE id = $1`, [run.eventPk]);
    expect(ev).toMatchObject({ event_id: "EV-01", status: "RUNNING", capacity: 60, reminder_gap_minutes: 1.5 });
    expect(new Date(ev.window_closes_at as string).toISOString()).toBe("2026-12-01T10:15:00.000Z");
    const gs = await q(`SELECT guest_id, is_vip, status, position, invite_sent_at FROM guests ORDER BY position`);
    expect(gs).toEqual([
      { guest_id: "G001", is_vip: true, status: "INVITED", position: 0, invite_sent_at: null },
      { guest_id: "G002", is_vip: false, status: "INVITED", position: 1, invite_sent_at: null },
    ]);
  });

  it("re-uploading the same event ID replaces the earlier run", async () => {
    const first = await store.createRun(event, guests, T0);
    const second = await store.createRun(event, guests, new Date(T0.getTime() + 60_000));
    const rows = await q(`SELECT id, status FROM events ORDER BY id`);
    expect(rows).toEqual([
      { id: first.eventPk, status: "REPLACED" },
      { id: second.eventPk, status: "RUNNING" },
    ]);
  });

  it("records a sent invitation and logs it", async () => {
    const run = await store.createRun(event, guests, T0);
    const at = new Date("2026-12-01T09:30:05Z");
    await store.recordInviteSent(run.guests[0].pk, at, {
      eventPk: run.eventPk,
      guestPk: run.guests[0].pk,
      kind: "INVITATION",
      to: "neha@example.com",
      subject: "[EV-01] You're invited",
      text: "hi",
      messageId: "<abc@gmail.com>",
    });
    const [g] = await q(`SELECT invite_sent_at, last_email_at FROM guests WHERE id = $1`, [run.guests[0].pk]);
    expect(new Date(g.invite_sent_at as string).toISOString()).toBe(at.toISOString());
    expect(new Date(g.last_email_at as string).toISOString()).toBe(at.toISOString());
    const msgs = await q(`SELECT direction, kind, message_id, to_email FROM messages`);
    expect(msgs).toEqual([
      { direction: "OUT", kind: "INVITATION", message_id: "<abc@gmail.com>", to_email: "neha@example.com" },
    ]);
  });

  it("snapshot: empty database, then the newest unreplaced run in file order, with no names or emails", async () => {
    expect(await store.latestSnapshot()).toEqual({ event: null, guests: [] });
    await store.createRun(event, guests, T0);
    const second = await store.createRun(event, guests, T0);
    await store.recordInviteSent(second.guests[1].pk, T0, {
      eventPk: second.eventPk,
      guestPk: second.guests[1].pk,
      kind: "INVITATION",
      to: "arjun@example.com",
      subject: "s",
      text: "t",
      messageId: null,
    });
    const snap = await store.latestSnapshot();
    expect(snap.event).toMatchObject({ event_id: "EV-01", status: "RUNNING", capacity: 60 });
    expect(snap.event?.window_closes_at).toBe("2026-12-01T10:15:00.000Z");
    expect(snap.guests).toEqual([
      { guest_id: "G001", status: "INVITED", seats: 0, invited: false },
      { guest_id: "G002", status: "INVITED", seats: 0, invited: true },
    ]);
    expect(JSON.stringify(snap)).not.toMatch(/@|Neha|Arjun/);
  });

  it("logs a host email with no event", async () => {
    await store.logOutgoing({
      eventPk: null,
      guestPk: null,
      kind: "UPLOAD_PROBLEM",
      to: "host@example.com",
      subject: "[EVENT] Upload problem: no emails were sent to guests",
      text: "x",
      messageId: null,
    });
    expect(await q(`SELECT kind, event_pk FROM messages`)).toEqual([{ kind: "UPLOAD_PROBLEM", event_pk: null }]);
  });
});
