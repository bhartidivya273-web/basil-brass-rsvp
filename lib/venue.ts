/**
 * Optional venue data from the enhanced workbook (sheets Tables, Seats, Venue_Layout) and the
 * sandbox replies (Demo_Replies). All coordinates are metres: origin top-left, x rightward,
 * y downward. A table's x/y is its CENTRE; a venue element's x/y is its TOP-LEFT corner.
 *
 * Planned seats are the host's PREFERENCES, never reservations. Attendance is decided by the
 * original case's rules (lib/allocate.ts, lib/close.ts); placement (lib/seating.ts) only maps
 * the people who are attending onto chairs and never changes who attends.
 */

export type TableShape = "round" | "rectangular" | "square" | "oval";

export type VenueTable = {
  table_id: string;
  table_label: string;
  shape: TableShape;
  /** Number of chairs. */
  capacity: number;
  center_x_m: number;
  center_y_m: number;
  /** Round: diameter is width_m (depth_m equals it). Others: the table top. Defaults filled in by the parser. */
  width_m: number;
  depth_m: number;
  rotation_deg: number;
};

export type PlannedSeat = {
  seat_id: string;
  table_id: string;
  /** 1-based, clockwise from the top for round tables. */
  seat_number: number;
  planned_guest_id: string | null;
  /** 0 = the invited guest, 1 = first person they bring, and so on. Null if no one is planned here. */
  party_member_index: number | null;
};

export type ElementType = "room" | "stage" | "entrance" | "buffet" | "aisle" | "bar" | "dance_floor" | "other";

export type VenueElement = {
  element_id: string;
  element_type: ElementType;
  label: string;
  x_m: number;
  y_m: number;
  width_m: number;
  depth_m: number;
};

export type Venue = {
  /** The Event sheet's venue_name, or the Room element's label. */
  name: string | null;
  /** The room boundary, from the Room element, or null if the layout has none. */
  room: { width_m: number; depth_m: number } | null;
  tables: VenueTable[];
  seats: PlannedSeat[];
  elements: VenueElement[];
  illustrative?: boolean;
};

/** A reply used only in sandbox mode. Never sent anywhere, never mixed with live data. */
export type DemoReply = {
  guest_id: string;
  minutes_after_first_email: number;
  reply_text: string;
};

/** Optional extras on the Event sheet. */
export type EventExtras = {
  venue_name: string | null;
  event_type: string | null;
  /** As written by the host, e.g. "10 Dec 2026, 7 PM". Separate from the RSVP deadline. */
  event_start_local: string | null;
  timezone: string | null;
};

/** Optional extras on the Guests sheet. */
export type GuestExtras = {
  preferred_table_id: string | null;
  group_label: string | null;
};

/**
 * A problem found in an OPTIONAL sheet (Tables, Seats, Venue_Layout, or Demo_Replies).
 * Never an error: it never blocks the invitations. `row` is the 1-based Excel row (null when
 * the problem is about the whole sheet or a missing column).
 */
export type VenueIssue = {
  sheet: string;
  row: number | null;
  field: string | null;
  problem: string;
  fix: string;
};
