import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import type { EventInfo, GuestRow } from "./parseWorkbook";
import type { OutgoingLog, Store, StoredGuest } from "./store";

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
];

/** Runs one parameterised SQL statement and returns its rows. */
export type QueryFn = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

export type SqlStore = Store & { ensureSchema(): Promise<void>; latestSnapshot(): Promise<StatusSnapshot> };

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

    async createRun(event: EventInfo, guests: GuestRow[], t0: Date) {
      await ensureSchema();
      const closes = new Date(t0.getTime() + event.rsvp_window_minutes * 60_000);
      const payload = JSON.stringify(
        guests.map((g) => ({
          guest_id: g.guest_id,
          name: g.name,
          email: g.email,
          is_vip: g.vip,
          position: g.position,
        })),
      );
      // One statement, so it is atomic: retire earlier runs, add the event, add its guests.
      const rows = (await sql.query(
        `WITH replaced AS (
           UPDATE events SET status = 'REPLACED' WHERE event_id = $1 AND status = 'RUNNING' RETURNING id
         ), ev AS (
           INSERT INTO events (event_id, name, capacity, host_email, reminder_gap_minutes, rsvp_window_minutes,
                               t0, window_closes_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id
         )
         INSERT INTO guests (event_pk, guest_id, name, email, is_vip, position)
         SELECT ev.id, g.guest_id, g.name, g.email, g.is_vip, g.position
         FROM ev, jsonb_to_recordset($9::jsonb)
           AS g(guest_id text, name text, email text, is_vip boolean, position integer)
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
         INSERT INTO messages (event_pk, guest_pk, direction, kind, message_id, to_email, subject, body, created_at)
         VALUES ($3, $1, 'OUT', $4, $5, $6, $7, $8, $2)`,
        [guestPk, at.toISOString(), log.eventPk, log.kind, log.messageId, log.to, log.subject, log.text],
      );
    },

    async logOutgoing(log: OutgoingLog) {
      await ensureSchema();
      await sql.query(
        `INSERT INTO messages (event_pk, guest_pk, direction, kind, message_id, to_email, subject, body)
         VALUES ($1, $2, 'OUT', $3, $4, $5, $6, $7)`,
        [log.eventPk, log.guestPk, log.kind, log.messageId, log.to, log.subject, log.text],
      );
    },

    /**
     * The newest event that hasn't been replaced, with one line per guest in file order.
     * Public, so it carries no names or email addresses.
     */
    async latestSnapshot(): Promise<StatusSnapshot> {
      await ensureSchema();
      const [ev] = await sql.query(
        `SELECT id, event_id, name, status, capacity, t0, window_closes_at, final_sent
         FROM events WHERE status <> 'REPLACED' ORDER BY created_at DESC, id DESC LIMIT 1`,
      );
      if (!ev) return { event: null, guests: [] };
      const rows = await sql.query(
        `SELECT guest_id, status, seats, invite_sent_at IS NOT NULL AS invited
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
          status: String(r.status),
          seats: Number(r.seats),
          invited: Boolean(r.invited),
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
  guests: { guest_id: string; status: string; seats: number; invited: boolean }[];
};
