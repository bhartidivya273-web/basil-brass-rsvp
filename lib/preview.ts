import { parseWorkbook, type ParseResult } from "./parseWorkbook";
import type { DemoReply, EventExtras, Venue, VenueIssue } from "./venue";

/**
 * What the host sees on the Review step: everything read from the file, checked, and nothing
 * saved or sent. Launching is a separate, explicit action (a normal upload).
 */
export type Preview = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  event: {
    event_id: string;
    event_name: string;
    venue_capacity: number;
    host_email: string;
    reminder_gap_minutes: number;
    rsvp_window_minutes: number;
  } | null;
  extras: EventExtras | null;
  guests: { guest_id: string; name: string; email: string; vip: boolean; preferred_table_id: string | null; group_label: string | null }[];
  vip_count: number;
  venue: Venue | null;
  /** Problems in the optional venue sheets: never block invitations; the host can continue without the layout. */
  venue_issues: VenueIssue[];
  demo_reply_count: number;
  demo_replies: DemoReply[];
  demo_issues: VenueIssue[];
  /** Which optional sheets were present. */
  formats: { venue: boolean; demo: boolean };
};

export function buildPreview(r: ParseResult): Preview {
  const guests = r.guests.map((g) => ({
    guest_id: g.guest_id,
    name: g.name,
    email: g.email,
    vip: g.vip,
    preferred_table_id: g.preferred_table_id ?? null,
    group_label: g.group_label ?? null,
  }));
  return {
    ok: r.ok,
    errors: r.errors,
    warnings: r.warnings,
    event: r.event,
    extras: r.ok ? r.extras : null,
    guests,
    vip_count: guests.filter((g) => g.vip).length,
    venue: r.venue,
    venue_issues: r.venueIssues,
    demo_reply_count: r.demo_replies.length,
    demo_replies: r.demo_replies,
    demo_issues: r.demoIssues,
    formats: { venue: r.venue !== null || r.venueIssues.length > 0, demo: r.demo_replies.length > 0 || r.demoIssues.length > 0 },
  };
}

export function previewWorkbook(bytes: Uint8Array): Preview {
  return buildPreview(parseWorkbook(bytes));
}

export type { DemoReply };
