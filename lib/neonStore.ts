import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import type { EventInfo, GuestRow } from "./parseWorkbook";
import type { ActiveRun, AppliedReply, EventDetails, OutgoingLog, SeenMessage, SentEffect, Store, StoredGuest, TickStore } from "./store";
import { parseStoredDietary } from "./headcount";
import { maskEmails, type ControlEvent, type ControlSnapshot } from "./controlRoom";

/**
 * Tables are created by the app on first use, so no one has to run SQL by hand.
 * Each statement is idempotent (IF NOT EXISTS).
 */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS events (
    id bigserial PRIMARY KEY,
    event_id text NOT NULL,
    name text NOT NULL,
    capacity integer NOT NULL,
    host_email text NOT NULL,
    reminder_gap_minutes double precision NOT NULL,
    rsvp_window_minutes double precision NOT NULL,
    t0 timestamptz NOT NULL,
    window_closes_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'RUNNING',
    final_sent boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS events_event_id_idx ON events (event_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS guests (
    id bigserial PRIMARY KEY,
    event_pk bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    guest_id text NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    is_vip boolean NOT NULL,
    position integer NOT NULL,
    status text NOT NULL DEFAULT 'INVITED',
    plus_ones integer NOT NULL DEFAULT 0,
    dietary jsonb NOT NULL DEFAULT '[]'::jsonb,
    dietary_raw text,
    seats integer NOT NULL DEFAULT 0,
    invite_sent_at timestamptz,
    reminders_sent integer NOT NULL DEFAULT 0,
    clarifications_sent integer NOT NULL DEFAULT 0,
    last_email_at timestamptz,
    replied_at timestamptz,
    escalated boolean NOT NULL DEFAULT false,
    UNIQUE (event_pk, guest_id)
  )`,
  `CREATE INDEX IF NOT EXISTS guests_email_idx ON guests (lower(email))`,
  `CREATE TABLE IF NOT EXISTS messages (
    id bigserial PRIMARY KEY,
    event_pk bigint REFERENCES events(id) ON DELETE SET NULL,
    guest_pk bigint REFERENCES guests(id) ON DELETE SET NULL,
    direction text NOT NULL,
    kind text NOT NULL,
    message_id text,
    to_email text,
    from_email text,
    subject text,
    body text,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS messages_in_message_id ON messages (message_id)
     WHERE direction = 'IN' AND message_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS tick_lock (
    id integer PRIMARY KEY,
    locked_until timestamptz
  )`,
  `INSERT INTO tick_lock (id, locked_until) VALUES (1, NULL) ON CONFLICT (id) DO NOTHING`,
  // Step 4 additions. ADD COLUMN IF NOT EXISTS keeps databases created by Step 3 working.
  `ALTER TABLE guests ADD COLUMN IF NOT EXISTS opted_out boolean NOT NULL DEFAULT false`,
  `ALTER TABLE tick_lock ADD COLUMN IF NOT EXISTS last_run_at timestamptz`,
  `CREATE INDEX IF NOT EXISTS messages_message_id_idx ON messages (message_id)`,
  // Step 5 additions.
  `ALTER TABLE guests ADD COLUMN IF NOT EXISTS close_email_sent boolean NOT NULL DEFAULT false`,
  // Step 6: match replies by the Message-ID they quote.
  `ALTER TABLE messages ADD COLUMN IF NOT EXISTS rfc_message_id text`,
  `CREATE INDEX IF NOT EXISTS messages_rfc_message_id_idx ON messages (rfc_message_id)`,
  // Enhanced workbook: optional venue details and the host's table preferences.
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS details jsonb`,
  `ALTER TABLE guests ADD COLUMN IF NOT EXISTS preferred_table_id text`,
  `ALTER TABLE guests ADD COLUMN IF NOT EXISTS group_label text`,
];

/** Runs one parameterised SQL statement and returns its rows. */
export type QueryFn = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

export type SqlStore = Store &
  TickStore & {
    ensureSchema(): Promise<void>;
    latestSnapshot(): Promise<StatusSnapshot>;
    controlRoom(): Promise<ControlSnapshot>;
  };

const toDate = (v: unknown): Date | null => (v === null || v === undefined ? null : new Date(v as string));

export function neonStore(url: string): SqlStore {
  const sql: NeonQueryFunction<false, false> = neon(url);
  return sqlStore((text, params) => sql.query(text, params) as Promise<Record<string, unknown>[]>);
}

/** The store, on top of any Postgres query function (Neon in production, PGlite in tests). */
export function sqlStore(query: QueryFn): SqlStore {
  const sql = { query };
  let ready: Promise<void> | null = null;

  function ensureSchema(): Promise<void> {
    ready ??= (async () => {
      for (const stmt of SCHEMA) await sql.query(stmt);
    })().catch((e) => {
      ready = null; // retry on the next call
      throw e;
    });
    return ready;
  }

  return {
    ensureSchema,

    async createRun(event: EventInfo, guests: GuestRow[], t0: Date, details?: EventDetails) {
      await ensureSchema();
      const closes = new Date(t0.getTime() + event.rsvp_window_minutes * 60_000);
      const payload = JSON.stringify(
        guests.map((g) => ({
          guest_id: g.guest_id,
          name: g.name,
          email: g.email,
          is_vip: g.vip,
          position: g.position,
          preferred_table_id: g.preferred_table_id ?? null,
          group_label: g.group_label ?? null,
        })),
      );
      // One statement, so it is atomic: retire earlier runs, add the event, add its guests.
      const rows = (await sql.query(
        `WITH replaced AS (
           UPDATE events SET status = 'REPLACED' WHERE event_id = $1 AND status = 'RUNNING' RETURNING id
         ), ev AS (
           INSERT INTO events (event_id, name, capacity, host_email, reminder_gap_minutes, rsvp_window_minutes,
                               t0, window_closes_at, details)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $10::jsonb)
           RETURNING id
         )
         INSERT INTO guests (event_pk, guest_id, name, email, is_vip, position, preferred_table_id, group_label)
         SELECT ev.id, g.guest_id, g.name, g.email, g.is_vip, g.position, g.preferred_table_id, g.group_label
         FROM ev, jsonb_to_recordset($9::jsonb)
           AS g(guest_id text, name text, email text, is_vip boolean, position integer, preferred_table_id text, group_label text)
         RETURNING id, event_pk, position`,
        [
          event.event_id,
          event.event_name,
          event.venue_capacity,
          event.host_email,
          event.reminder_gap_minutes,
          event.rsvp_window_minutes,
          t0.toISOString(),
          closes.toISOString(),
          payload,
          details ? JSON.stringify(details) : null,
        ],
      )) as unknown as { id: string | number; event_pk: string | number; position: number }[];

      const byPosition = new Map(rows.map((r) => [r.position, Number(r.id)]));
      const stored: StoredGuest[] = guests.map((g) => ({ ...g, pk: byPosition.get(g.position)! }));
      return { eventPk: Number(rows[0].event_pk), guests: stored };
    },

    async recordInviteSent(guestPk: number, at: Date, log: OutgoingLog) {
      await sql.query(
        `WITH g AS (
           UPDATE guests SET invite_sent_at = $2, last_email_at = $2 WHERE id = $1 RETURNING id
         )
         INSERT INTO messages (event_pk, guest_pk, direction, kind, message_id, to_email, subject, body, created_at, rfc_message_id)
         VALUES ($3, $1, 'OUT', $4, $5, $6, $7, $8, $2, $9)`,
        [guestPk, at.toISOString(), log.eventPk, log.kind, log.messageId, log.to, log.subject, log.text, log.rfcMessageId ?? null],
      );
    },

    async logOutgoing(log: OutgoingLog) {
      await ensureSchema();
      await sql.query(
        `INSERT INTO messages (event_pk, guest_pk, direction, kind, message_id, to_email, subject, body, rfc_message_id)
         VALUES ($1, $2, 'OUT', $3, $4, $5, $6, $7, $8)`,
        [log.eventPk, log.guestPk, log.kind, log.messageId, log.to, log.subject, log.text, log.rfcMessageId ?? null],
      );
    },

    async tryLock(now: Date, leaseMs: number, minGapMs: number) {
      await ensureSchema();
      const rows = await sql.query(
        `UPDATE tick_lock
           SET locked_until = $1::timestamptz + make_interval(secs => $2::double precision / 1000),
               last_run_at = $1::timestamptz
         WHERE id = 1
           AND (locked_until IS NULL OR locked_until <= $1::timestamptz)
           AND (last_run_at IS NULL OR last_run_at <= $1::timestamptz - make_interval(secs => $3::double precision / 1000))
         RETURNING id`,
        [now.toISOString(), leaseMs, minGapMs],
      );
      return rows.length === 1;
    },

    async unlock() {
      await sql.query(`UPDATE tick_lock SET locked_until = NULL WHERE id = 1`);
    },

    async activeRuns(now: Date): Promise<ActiveRun[]> {
      await ensureSchema();
      const events = await sql.query(
        `SELECT id, event_id, name, status, t0, window_closes_at, capacity, host_email, reminder_gap_minutes, final_sent
         FROM events
         WHERE status = 'RUNNING'
            OR (status = 'CLOSED' AND window_closes_at > $1::timestamptz - interval '1 day')
         ORDER BY created_at DESC, id DESC`,
        [now.toISOString()],
      );
      if (events.length === 0) return [];
      const guests = await sql.query(
        `SELECT id, event_pk, guest_id, name, email, status, clarifications_sent, invite_sent_at, is_vip, position,
                plus_ones, seats, dietary, replied_at, reminders_sent, last_email_at, escalated, close_email_sent
         FROM guests WHERE event_pk = ANY($1::bigint[]) ORDER BY event_pk, position`,
        [events.map((e) => Number(e.id))],
      );
      return events.map((e) => ({
        eventPk: Number(e.id),
        event_id: String(e.event_id),
        name: String(e.name),
        status: e.status as ActiveRun["status"],
        t0: toDate(e.t0)!,
        window_closes_at: toDate(e.window_closes_at)!,
        capacity: Number(e.capacity),
        host_email: String(e.host_email),
        reminder_gap_minutes: Number(e.reminder_gap_minutes),
        final_sent: Boolean(e.final_sent),
        guests: guests
          .filter((g) => Number(g.event_pk) === Number(e.id))
          .map((g) => ({
            pk: Number(g.id),
            guest_id: String(g.guest_id),
            name: String(g.name),
            email: String(g.email),
            status: g.status as ActiveRun["guests"][number]["status"],
            clarifications_sent: Number(g.clarifications_sent),
            invite_sent_at: toDate(g.invite_sent_at),
            vip: Boolean(g.is_vip),
            position: Number(g.position),
            plus_ones: Number(g.plus_ones),
            seats: Number(g.seats),
            dietary: parseStoredDietary(g.dietary),
            replied_at: toDate(g.replied_at),
            reminders_sent: Number(g.reminders_sent),
            last_email_at: toDate(g.last_email_at),
            escalated: Boolean(g.escalated),
            close_email_sent: Boolean(g.close_email_sent),
          })),
      }));
    },

    async knownMessageIds(ids: string[]) {
      if (ids.length === 0) return new Set<string>();
      await ensureSchema();
      const rows = await sql.query(`SELECT DISTINCT message_id FROM messages WHERE message_id = ANY($1::text[])`, [
        ids,
      ]);
      return new Set(rows.map((r) => String(r.message_id)));
    },

    async recordSeen(m: SeenMessage) {
      await sql.query(
        `INSERT INTO messages (event_pk, guest_pk, direction, kind, message_id, from_email, subject, body, created_at)
         VALUES ($1, $2, 'IN', $3, $4, $5, $6, $7, $8::timestamptz)
         ON CONFLICT (message_id) WHERE direction = 'IN' AND message_id IS NOT NULL DO NOTHING`,
        [
          m.eventPk ?? null,
          m.guestPk ?? null,
          m.kind,
          m.gmailId,
          m.from ?? null,
          m.subject ?? null,
          m.body ?? null,
          m.receivedAt.toISOString(),
        ],
      );
    },

    async closeRun(eventPk: number, outcomes: { pk: number; status: string; seats: number }[]) {
      const rows = await sql.query(
        `WITH ev AS (
           UPDATE events SET status = 'CLOSED' WHERE id = $1 AND status = 'RUNNING' RETURNING id
         ), upd AS (
           UPDATE guests g SET status = o.status, seats = o.seats
           FROM ev, jsonb_to_recordset($2::jsonb) AS o(pk bigint, status text, seats integer)
           WHERE g.id = o.pk AND g.event_pk = ev.id
           RETURNING g.id
         )
         SELECT (SELECT count(*) FROM ev)::int AS closed, (SELECT count(*) FROM upd)::int AS updated`,
        [eventPk, JSON.stringify(outcomes)],
      );
      return Number(rows[0]?.closed) === 1;
    },

    async outgoingReferences(eventPks: number[]) {
      if (eventPks.length === 0) return new Map<string, number>();
      const rows = await sql.query(
        `SELECT rfc_message_id, guest_pk FROM messages
         WHERE direction = 'OUT' AND guest_pk IS NOT NULL AND rfc_message_id IS NOT NULL
           AND event_pk = ANY($1::bigint[])`,
        [eventPks],
      );
      return new Map(rows.map((r) => [String(r.rfc_message_id), Number(r.guest_pk)]));
    },

    async markSent(effect: SentEffect, at: Date, log: OutgoingLog) {
      const target =
        effect.kind === "final"
          ? `UPDATE events SET final_sent = true WHERE id = $1 RETURNING id`
          : effect.kind === "reminder"
            ? `UPDATE guests SET reminders_sent = reminders_sent + 1, last_email_at = $2::timestamptz WHERE id = $1 RETURNING id`
            : effect.kind === "escalation"
              ? `UPDATE guests SET escalated = true WHERE id = $1 RETURNING id`
              : `UPDATE guests SET close_email_sent = true, last_email_at = $2::timestamptz WHERE id = $1 RETURNING id`;
      const id = effect.kind === "final" ? effect.eventPk : effect.guestPk;
      await sql.query(
        `WITH t AS (${target})
         INSERT INTO messages (event_pk, guest_pk, direction, kind, message_id, to_email, subject, body, created_at, rfc_message_id)
         SELECT $3, $4, 'OUT', $5, $6, $7, $8, $9, $2::timestamptz, $10 FROM t`,
        [id, at.toISOString(), log.eventPk, log.guestPk, log.kind, log.messageId, log.to, log.subject, log.text, log.rfcMessageId ?? null],
      );
    },

    async applyReply(a: AppliedReply) {
      const c = a.clarification;
      await sql.query(
        `WITH g AS (
           UPDATE guests SET
             status = $2,
             opted_out = opted_out OR $3::boolean,
             plus_ones = $4::integer,
             dietary = $5::jsonb,
             dietary_raw = $6,
             replied_at = $7::timestamptz,
             clarifications_sent = $8::integer,
             last_email_at = COALESCE($9::timestamptz, last_email_at)
           WHERE id = $1
           RETURNING id, event_pk
         ), reply AS (
           INSERT INTO messages (event_pk, guest_pk, direction, kind, message_id, from_email, subject, body, created_at)
           SELECT g.event_pk, g.id, 'IN', 'REPLY', $10, $11, $12, $13, $14::timestamptz FROM g
           RETURNING id
         )
         INSERT INTO messages (event_pk, guest_pk, direction, kind, message_id, to_email, subject, body, created_at, rfc_message_id)
         SELECT g.event_pk, g.id, 'OUT', 'CLARIFICATION', $15, $16, $17, $18, $9::timestamptz, $19
         FROM g WHERE $15::text IS NOT NULL`,
        [
          a.guestPk,
          a.status,
          a.opted_out,
          a.plus_ones,
          JSON.stringify(a.dietary),
          a.dietary_other.length ? a.dietary_other.join("; ") : null,
          a.replied_at.toISOString(),
          a.clarifications_sent,
          c ? c.at.toISOString() : null,
          a.reply.gmailId,
          a.reply.from,
          a.reply.subject,
          a.reply.body,
          a.reply.receivedAt.toISOString(),
          c ? c.messageId : null,
          c ? c.to : null,
          c ? c.subject : null,
          c ? c.text : null,
          c?.rfcMessageId ?? null,
        ],
      );
    },

    /**
     * The newest event that hasn't been replaced, with one line per guest in file order.
     * Public, so it carries guest IDs and names but never email addresses.
     */
    /** The control room: richer guest rows and the message log, with text but no addresses. */
    async outgoingGmailIds(guestPk: number): Promise<string[]> {
      const rows = await sql.query(
        `SELECT message_id FROM messages
         WHERE guest_pk = $1 AND direction = 'OUT' AND message_id IS NOT NULL
         ORDER BY created_at DESC, id DESC LIMIT 5`,
        [guestPk],
      );
      return rows.map((r) => String(r.message_id));
    },

    async controlRoom(): Promise<ControlSnapshot> {
      await ensureSchema();
      const [ev] = await sql.query(
        `SELECT id, event_id, name, status, capacity, t0, window_closes_at, final_sent,
                reminder_gap_minutes, rsvp_window_minutes, details
         FROM events WHERE status <> 'REPLACED' ORDER BY created_at DESC, id DESC LIMIT 1`,
      );
      if (!ev) return { event: null, guests: [], messages: [] };
      const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string).toISOString());
      const [gs, ms] = await Promise.all([
        sql.query(
          `SELECT guest_id, name, is_vip, status, plus_ones, seats, dietary, invite_sent_at, reminders_sent,
                  clarifications_sent, last_email_at, replied_at, opted_out, escalated, preferred_table_id, group_label
           FROM guests WHERE event_pk = $1 ORDER BY position`,
          [ev.id],
        ),
        sql.query(
          `SELECT m.id, m.direction, m.kind, m.subject, m.body, m.created_at, g.guest_id
           FROM messages m LEFT JOIN guests g ON g.id = m.guest_pk
           WHERE m.event_pk = $1 AND m.kind NOT IN ('OURS', 'UNKNOWN_SENDER')
           ORDER BY m.created_at DESC, m.id DESC LIMIT 400`,
          [ev.id],
        ),
      ]);
      return {
        event: {
          event_id: String(ev.event_id),
          name: String(ev.name),
          status: String(ev.status),
          capacity: Number(ev.capacity),
          t0: iso(ev.t0)!,
          window_closes_at: iso(ev.window_closes_at)!,
          final_sent: Boolean(ev.final_sent),
          reminder_gap_minutes: Number(ev.reminder_gap_minutes),
          rsvp_window_minutes: Number(ev.rsvp_window_minutes),
          details: (ev.details ?? null) as ControlEvent["details"],
        },
        guests: gs.map((r) => ({
          guest_id: String(r.guest_id),
          name: String(r.name),
          vip: Boolean(r.is_vip),
          status: String(r.status),
          plus_ones: Number(r.plus_ones),
          seats: Number(r.seats),
          dietary: parseStoredDietary(r.dietary),
          invited_at: iso(r.invite_sent_at),
          reminders_sent: Number(r.reminders_sent),
          clarifications_sent: Number(r.clarifications_sent),
          last_email_at: iso(r.last_email_at),
          replied_at: iso(r.replied_at),
          opted_out: Boolean(r.opted_out),
          escalated: Boolean(r.escalated),
          preferred_table_id: r.preferred_table_id === null || r.preferred_table_id === undefined ? null : String(r.preferred_table_id),
          group_label: r.group_label === null || r.group_label === undefined ? null : String(r.group_label),
        })),
        messages: ms.map((r) => ({
          id: Number(r.id),
          direction: r.direction === "IN" ? ("IN" as const) : ("OUT" as const),
          kind: String(r.kind),
          guest_id: r.guest_id === null || r.guest_id === undefined ? null : String(r.guest_id),
          subject: r.subject === null || r.subject === undefined ? null : maskEmails(String(r.subject)),
          body: r.body === null || r.body === undefined || String(r.body).trim() === "" ? null : maskEmails(String(r.body)),
          at: iso(r.created_at)!,
        })),
      };
    },

    async latestSnapshot(): Promise<StatusSnapshot> {
      await ensureSchema();
      const [ev] = await sql.query(
        `SELECT id, event_id, name, status, capacity, t0, window_closes_at, final_sent
         FROM events WHERE status <> 'REPLACED' ORDER BY created_at DESC, id DESC LIMIT 1`,
      );
      if (!ev) return { event: null, guests: [] };
      const rows = await sql.query(
        `SELECT guest_id, name, status, seats, invite_sent_at IS NOT NULL AS invited, is_vip, plus_ones, dietary
         FROM guests WHERE event_pk = $1 ORDER BY position`,
        [ev.id],
      );
      return {
        event: {
          event_id: String(ev.event_id),
          name: String(ev.name),
          status: String(ev.status),
          capacity: Number(ev.capacity),
          t0: new Date(ev.t0 as string).toISOString(),
          window_closes_at: new Date(ev.window_closes_at as string).toISOString(),
          final_sent: Boolean(ev.final_sent),
        },
        guests: rows.map((r) => ({
          guest_id: String(r.guest_id),
          name: String(r.name),
          status: String(r.status),
          seats: Number(r.seats),
          invited: Boolean(r.invited),
          vip: Boolean(r.is_vip),
          plus_ones: Number(r.plus_ones),
          dietary: parseStoredDietary(r.dietary),
        })),
      };
    },
  };
}

export type StatusSnapshot = {
  event: {
    event_id: string;
    name: string;
    status: string;
    capacity: number;
    t0: string;
    window_closes_at: string;
    final_sent: boolean;
  } | null;
  guests: {
    guest_id: string;
    name: string;
    status: string;
    seats: number;
    invited: boolean;
    vip: boolean;
    plus_ones: number;
    dietary: { guest: string[]; plus_ones: string[][] };
  }[];
};
