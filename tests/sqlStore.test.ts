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
      { guest_id: "G001", name: "Neha", status: "INVITED", seats: 0, invited: false, vip: true, plus_ones: 0, dietary: { guest: [], plus_ones: [] } },
      { guest_id: "G002", name: "Arjun", status: "INVITED", seats: 0, invited: true, vip: false, plus_ones: 0, dietary: { guest: [], plus_ones: [] } },
    ]);
    // The public board shows names, but never an email address.
    expect(JSON.stringify(snap)).not.toMatch(/@/);
  });

  it("control room: guest rows and a message log with the text but no email addresses", async () => {
    expect(await store.controlRoom()).toEqual({ event: null, guests: [], messages: [] });
    const run = await store.createRun(event, guests, T0);
    await store.recordInviteSent(run.guests[0].pk, T0, {
      eventPk: run.eventPk,
      guestPk: run.guests[0].pk,
      kind: "INVITATION",
      to: "neha@example.com",
      subject: "[EV-01] You're invited",
      text: "Dear Neha, reply to neha@example.com or call us.",
      messageId: null,
    });
    const room = await store.controlRoom();
    expect(room.event).toMatchObject({ event_id: "EV-01", reminder_gap_minutes: 1.5, rsvp_window_minutes: 45 });
    expect(room.guests.map((g) => [g.guest_id, g.name, g.vip, g.invited_at !== null])).toEqual([
      ["G001", "Neha", true, true],
      ["G002", "Arjun", false, false],
    ]);
    expect(room.messages).toEqual([
      { id: expect.any(Number), direction: "OUT", kind: "INVITATION", guest_id: "G001", subject: "[EV-01] You're invited", body: "Dear Neha, reply to [email hidden] or call us.", at: T0.toISOString() },
    ]);
    expect(JSON.stringify(room)).not.toMatch(/@/);
  });

  it("outgoingGmailIds: the Gmail ids sent to one guest, newest first, ignoring other guests", async () => {
    const run = await store.createRun(event, guests, T0);
    const [a, b] = run.guests;
    const log = (guestPk: number, messageId: string | null) => ({ eventPk: run.eventPk, guestPk, kind: "INVITATION" as const, to: "x@example.com", subject: "s", text: "t", messageId });
    await store.recordInviteSent(a.pk, T0, log(a.pk, "gm-a-invite"));
    await store.recordInviteSent(b.pk, T0, log(b.pk, "gm-b-invite"));
    await store.markSent({ kind: "reminder", guestPk: a.pk }, new Date(T0.getTime() + 60_000), { ...log(a.pk, "gm-a-rem1"), kind: "REMINDER" as const });
    expect(await store.outgoingGmailIds!(a.pk)).toEqual(["gm-a-rem1", "gm-a-invite"]);
    expect(await store.outgoingGmailIds!(b.pk)).toEqual(["gm-b-invite"]);
  });

  it("saves the venue, the event extras and each guest's table preference, and gives them back", async () => {
    const venue = { name: "Orchid Hall", room: { width_m: 10, depth_m: 8 }, tables: [], seats: [], elements: [] };
    const withPrefs = guests.map((g, i) => ({ ...g, preferred_table_id: i === 0 ? "T01" : null, group_label: i === 0 ? "Client team" : null }));
    await store.createRun(event, withPrefs, T0, { extras: { venue_name: "Orchid Hall", event_type: "Client dinner", event_start_local: "10 Dec 2026, 7 PM", timezone: "Asia/Kolkata" }, venue });
    const room = await store.controlRoom();
    expect(room.event?.details?.extras?.venue_name).toBe("Orchid Hall");
    expect(room.event?.details?.venue?.name).toBe("Orchid Hall");
    expect(room.guests.map((g) => [g.guest_id, g.preferred_table_id, g.group_label])).toEqual([["G001", "T01", "Client team"], ["G002", null, null]]);
    // The original two-sheet path stores nothing extra and still works.
    await store.createRun({ ...event, event_id: "EV-02" }, guests, T0);
    const plain = await store.controlRoom();
    expect(plain.event?.details).toBeNull();
    expect(plain.guests[0].preferred_table_id).toBeNull();
  });

  it("tick lock: one holder at a time, released by unlock, and an optional minimum gap", async () => {
    const t = new Date("2026-12-01T10:00:00Z");
    expect(await store.tryLock(t, 55_000, 0)).toBe(true);
    expect(await store.tryLock(new Date(t.getTime() + 1000), 55_000, 0)).toBe(false); // held
    expect(await store.tryLock(new Date(t.getTime() + 56_000), 55_000, 0)).toBe(true); // lease expired
    await store.unlock();
    const later = new Date(t.getTime() + 60_000);
    expect(await store.tryLock(later, 55_000, 30_000)).toBe(false); // last run 4 s ago < 30 s gap
    await store.unlock();
    expect(await store.tryLock(new Date(t.getTime() + 90_000), 55_000, 30_000)).toBe(true);
  });

  it("activeRuns: running events newest first with guests in order; replaced runs left out", async () => {
    await store.createRun(event, guests, T0);
    const second = await store.createRun({ ...event, event_id: "EV-02" }, guests, T0);
    await store.createRun(event, guests, T0); // replaces the first EV-01 run
    const runs = await store.activeRuns(T0);
    expect(runs.map((r) => r.event_id)).toEqual(["EV-01", "EV-02"]);
    expect(runs[1].eventPk).toBe(second.eventPk);
    expect(runs[0].guests.map((g) => [g.guest_id, g.status, g.clarifications_sent, g.invite_sent_at])).toEqual([
      ["G001", "INVITED", 0, null],
      ["G002", "INVITED", 0, null],
    ]);
    expect(runs[0].window_closes_at.toISOString()).toBe("2026-12-01T10:15:00.000Z");
  });

  it("knownMessageIds covers both our sends and messages we've seen; recordSeen is idempotent", async () => {
    const run = await store.createRun(event, guests, T0);
    await store.recordInviteSent(run.guests[0].pk, T0, {
      eventPk: run.eventPk, guestPk: run.guests[0].pk, kind: "INVITATION",
      to: "neha@example.com", subject: "s", text: "t", messageId: "sent-1",
    });
    const seen = { gmailId: "in-1", kind: "UNKNOWN_SENDER" as const, receivedAt: T0 };
    await store.recordSeen(seen);
    await store.recordSeen(seen); // second time: no error, no duplicate
    expect(await store.knownMessageIds(["sent-1", "in-1", "new-1"])).toEqual(new Set(["sent-1", "in-1"]));
    const rows = await q(`SELECT kind, from_email, body FROM messages WHERE message_id = 'in-1'`);
    expect(rows).toEqual([{ kind: "UNKNOWN_SENDER", from_email: null, body: null }]);
  });

  it("applyReply updates the guest and logs the reply and the clarification together", async () => {
    const run = await store.createRun(event, guests, T0);
    const g = run.guests[1];
    const at = new Date("2026-12-01T10:01:00Z");
    await store.applyReply({
      guestPk: g.pk,
      status: "CLARIFYING",
      opted_out: false,
      plus_ones: 0,
      dietary: { guest: [], plus_ones: [] },
      dietary_other: [],
      replied_at: at,
      clarifications_sent: 1,
      reply: { gmailId: "r-1", from: "arjun@example.com", subject: "Re: [EV-01]", body: "maybe", receivedAt: at },
      clarification: { messageId: "c-1", to: "arjun@example.com", subject: "[EV-01] Quick check", text: "…", at },
    });
    const [row] = await q(`SELECT status, clarifications_sent, last_email_at, opted_out FROM guests WHERE id = $1`, [g.pk]);
    expect(row).toMatchObject({ status: "CLARIFYING", clarifications_sent: 1, opted_out: false });
    expect(new Date(row.last_email_at as string).toISOString()).toBe(at.toISOString());
    // Both rows come from one statement, so their id order is not defined: sort by direction.
    const msgs = await q(`SELECT direction, kind, message_id, body FROM messages ORDER BY direction`);
    expect(msgs).toEqual([
      { direction: "IN", kind: "REPLY", message_id: "r-1", body: "maybe" },
      { direction: "OUT", kind: "CLARIFICATION", message_id: "c-1", body: "…" },
    ]);

    await store.applyReply({
      guestPk: g.pk,
      status: "ACCEPTED",
      opted_out: false,
      plus_ones: 1,
      dietary: { guest: ["vegetarian"], plus_ones: [["other"]] },
      dietary_other: ["low sodium"],
      replied_at: at,
      clarifications_sent: 1,
      reply: { gmailId: "r-2", from: "arjun@example.com", subject: "Re:", body: "yes +1", receivedAt: at },
      clarification: null,
    });
    const [after] = await q(`SELECT status, plus_ones, dietary, dietary_raw FROM guests WHERE id = $1`, [g.pk]);
    expect(after).toEqual({
      status: "ACCEPTED",
      plus_ones: 1,
      dietary: { guest: ["vegetarian"], plus_ones: [["other"]] },
      dietary_raw: "low sodium",
    });
    expect((await q(`SELECT count(*)::int AS n FROM messages`))[0].n).toBe(3);
  });

  it("an opt-out sticks even if a later state change passes opted_out = false", async () => {
    const run = await store.createRun(event, guests, T0);
    const base = {
      guestPk: run.guests[0].pk, status: "DECLINED" as const, plus_ones: 0,
      dietary: { guest: [], plus_ones: [] }, dietary_other: [], replied_at: T0, clarifications_sent: 0, clarification: null,
    };
    await store.applyReply({ ...base, opted_out: true, reply: { gmailId: "a", from: "x", subject: "s", body: "stop", receivedAt: T0 } });
    await store.applyReply({ ...base, opted_out: false, reply: { gmailId: "b", from: "x", subject: "s", body: "no", receivedAt: T0 } });
    const [row] = await q(`SELECT opted_out FROM guests WHERE id = $1`, [run.guests[0].pk]);
    expect(row.opted_out).toBe(true);
  });

  it("activeRuns carries everything the close needs", async () => {
    await store.createRun(event, guests, T0);
    const [r] = await store.activeRuns(T0);
    expect(r).toMatchObject({ capacity: 60, host_email: "host@example.com", reminder_gap_minutes: 1.5, final_sent: false });
    expect(r.guests[0]).toMatchObject({
      vip: true,
      position: 0,
      plus_ones: 0,
      seats: 0,
      dietary: { guest: [], plus_ones: [] },
      replied_at: null,
      reminders_sent: 0,
      last_email_at: null,
      escalated: false,
      close_email_sent: false,
    });
  });

  it("closeRun sets every final status and seats once; a second close changes nothing", async () => {
    const run = await store.createRun(event, guests, T0);
    const [a, b] = run.guests.map((g) => g.pk);
    expect(
      await store.closeRun(run.eventPk, [
        { pk: a, status: "ATTENDING", seats: 2 },
        { pk: b, status: "NO_REPLY", seats: 0 },
      ]),
    ).toBe(true);
    expect(await q(`SELECT guest_id, status, seats FROM guests ORDER BY position`)).toEqual([
      { guest_id: "G001", status: "ATTENDING", seats: 2 },
      { guest_id: "G002", status: "NO_REPLY", seats: 0 },
    ]);
    expect((await q(`SELECT status FROM events`))[0].status).toBe("CLOSED");

    expect(await store.closeRun(run.eventPk, [{ pk: a, status: "WAITLISTED", seats: 0 }])).toBe(false);
    expect((await q(`SELECT status FROM guests WHERE id = $1`, [a]))[0].status).toBe("ATTENDING");
  });

  it("closeRun never touches a REPLACED run or another event's guests", async () => {
    const first = await store.createRun(event, guests, T0);
    const second = await store.createRun(event, guests, T0); // first becomes REPLACED
    expect(await store.closeRun(first.eventPk, [{ pk: first.guests[0].pk, status: "ATTENDING", seats: 1 }])).toBe(false);
    expect(await store.closeRun(second.eventPk, [{ pk: first.guests[0].pk, status: "ATTENDING", seats: 1 }])).toBe(true);
    expect((await q(`SELECT status FROM guests WHERE id = $1`, [first.guests[0].pk]))[0].status).toBe("INVITED");
  });

  it("markSent updates the right flag or counter and logs the email", async () => {
    const run = await store.createRun(event, guests, T0);
    const g = run.guests[0].pk;
    const at = new Date("2026-12-01T09:50:00Z");
    const log = (kind: "REMINDER" | "ESCALATION" | "CONFIRMATION" | "FINAL_HEADCOUNT", id: string) => ({
      eventPk: run.eventPk, guestPk: kind === "FINAL_HEADCOUNT" ? null : g, kind, to: "x@example.com", subject: "s", text: "t", messageId: id,
    });
    await store.markSent({ kind: "reminder", guestPk: g }, at, log("REMINDER", "r1"));
    await store.markSent({ kind: "reminder", guestPk: g }, at, log("REMINDER", "r2"));
    await store.markSent({ kind: "escalation", guestPk: g }, at, log("ESCALATION", "e1"));
    await store.markSent({ kind: "close_email", guestPk: g }, at, log("CONFIRMATION", "c1"));
    await store.markSent({ kind: "final", eventPk: run.eventPk }, at, log("FINAL_HEADCOUNT", "f1"));
    const [row] = await q(`SELECT reminders_sent, escalated, close_email_sent, last_email_at FROM guests WHERE id = $1`, [g]);
    expect(row).toMatchObject({ reminders_sent: 2, escalated: true, close_email_sent: true });
    expect(new Date(row.last_email_at as string).toISOString()).toBe(at.toISOString());
    expect((await q(`SELECT final_sent FROM events`))[0].final_sent).toBe(true);
    expect((await q(`SELECT kind FROM messages ORDER BY message_id`)).map((r) => r.kind)).toEqual([
      "CONFIRMATION", "ESCALATION", "FINAL_HEADCOUNT", "REMINDER", "REMINDER",
    ]);
  });

  it("outgoingReferences maps each sent Message-ID to its guest, for the given events only", async () => {
    const run = await store.createRun(event, guests, T0);
    const other = await store.createRun({ ...event, event_id: "EV-09" }, guests, T0);
    const log = (eventPk: number, guestPk: number, rfc: string) => ({
      eventPk, guestPk, kind: "INVITATION" as const, to: "x", subject: "s", text: "t", messageId: rfc + "-id", rfcMessageId: rfc,
    });
    await store.recordInviteSent(run.guests[0].pk, T0, log(run.eventPk, run.guests[0].pk, "<a@x>"));
    await store.markSent({ kind: "reminder", guestPk: run.guests[1].pk }, T0, { ...log(run.eventPk, run.guests[1].pk, "<b@x>"), kind: "REMINDER" });
    await store.recordInviteSent(other.guests[0].pk, T0, log(other.eventPk, other.guests[0].pk, "<c@x>"));
    await store.recordInviteSent(run.guests[1].pk, T0, { ...log(run.eventPk, run.guests[1].pk, "x"), rfcMessageId: null });
    expect(await store.outgoingReferences([run.eventPk])).toEqual(
      new Map([
        ["<a@x>", run.guests[0].pk],
        ["<b@x>", run.guests[1].pk],
      ]),
    );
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
