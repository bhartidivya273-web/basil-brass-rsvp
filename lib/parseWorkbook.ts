import * as XLSX from "xlsx";
import type {
  DemoReply,
  ElementType,
  EventExtras,
  PlannedSeat,
  TableShape,
  Venue,
  VenueElement,
  VenueIssue,
  VenueTable,
} from "./venue";

export type { VenueIssue } from "./venue";

/** One event, read from the single data row of the `Event` sheet. */
export type EventInfo = {
  event_id: string;
  event_name: string;
  venue_capacity: number;
  host_email: string;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
};

/** One guest, read from the `Guests` sheet. `position` is 0-based file order. */
export type GuestRow = {
  guest_id: string;
  name: string;
  email: string;
  vip: boolean;
  position: number;
  /** Only present when the Guests sheet has a `preferred_table_id` column; null when that cell is blank. */
  preferred_table_id?: string | null;
  /** Only present when the Guests sheet has a `group_label` column; null when that cell is blank. */
  group_label?: string | null;
};

export type ParseResult = {
  ok: boolean;
  /** Filled only when ok. */
  event: EventInfo | null;
  /** Filled only when ok. */
  guests: GuestRow[];
  errors: string[];
  warnings: string[];
  /** Whatever could be read even from a bad file, so the host can be told what went wrong. */
  reportTo: { event_id: string | null; host_email: string | null };
  /** Optional Event-sheet extras (all null when absent or when the file is not ok). */
  extras: EventExtras;
  /** The optional venue (Tables, Seats, Venue_Layout), or null if absent or if it has any issue. */
  venue: Venue | null;
  /** Sandbox-only replies from Demo_Replies (valid rows, file order). Never used in live mode. */
  demo_replies: DemoReply[];
  /** Problems in Tables, Seats or Venue_Layout. Never errors; never block invitations. */
  venueIssues: VenueIssue[];
  /** Problems in Demo_Replies. Kept apart so they never affect the venue. */
  demoIssues: VenueIssue[];
};

export const MSG = {
  notXlsx: "This file isn't a readable .xlsx. Upload the Basil & Brass template.",
  noGuests: "The guest list has no guests.",
  eventRows: "Event sheet must have exactly one row.",
  noEventId: "The event has no event ID.",
  noEventName: "The event has no event name.",
  noHost: "The event has no host email, so there is no one to report to.",
  capacity: "Venue capacity must be a positive whole number.",
  gap: "Reminder gap must be a positive number of minutes.",
  window: "RSVP window must be a positive number of minutes.",
  longWindow: "This window is longer than the 2-hour target.",
  gapNotShorter: "The reminder gap is not shorter than the RSVP window, so no reminders will be sent.",
} as const;

const GUEST_COLS = ["guest_id", "name", "email", "vip"] as const;
const EVENT_COLS = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
] as const;

/** Earlier names from the spec, accepted as the template's names. */
const ALIASES: Record<string, string> = {
  is_vip: "vip",
  reminder_after_min: "reminder_gap_minutes",
  window_close_min: "rsvp_window_minutes",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NUMBER_RE = /^[+-]?\d+(\.\d+)?$/;
const MAX_ROWS = 5000;

type Cell = unknown;
type Table = { header: Map<string, number>; rows: { cells: Cell[]; excelRow: number }[] };

export function normaliseHeader(h: Cell): string {
  const key = text(h).toLowerCase().replace(/[\s-]+/g, "_");
  return ALIASES[key] ?? key;
}

function text(v: Cell): string {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

function isBlankRow(cells: Cell[]): boolean {
  return cells.every((c) => text(c) === "");
}

export function cleanEmail(v: Cell): string {
  return text(v).replace(/^mailto:/i, "").trim();
}

export function isEmail(s: string): boolean {
  return EMAIL_RE.test(s);
}

/** A number cell, or text like "60" or "1,000". Anything else is NaN. */
function toNumber(v: Cell): number {
  if (typeof v === "number") return v;
  const s = text(v).replace(/,/g, "");
  return NUMBER_RE.test(s) ? Number(s) : NaN;
}

/** true/false for a recognised VIP value, null if unrecognised. Blank = not a VIP. */
function toVip(v: Cell): boolean | null {
  if (typeof v === "boolean") return v;
  const s = text(v).toLowerCase();
  if (["yes", "y", "true", "1"].includes(s)) return true;
  if (["no", "n", "false", "0", ""].includes(s)) return false;
  return null;
}

function findSheet(wb: XLSX.WorkBook, name: string): XLSX.WorkSheet | null {
  const want = name.toLowerCase();
  const actual = wb.SheetNames.find((n) => n.trim().toLowerCase() === want);
  return actual ? wb.Sheets[actual] : null;
}

/** Header = first non-blank row. Data = every later non-blank row, with its Excel row number. */
function readTable(ws: XLSX.WorkSheet): Table | null {
  const grid = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: true });
  const offset = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]).s.r : 0;
  const headerIdx = grid.findIndex((r) => !isBlankRow(r));
  if (headerIdx === -1) return null;

  const header = new Map<string, number>();
  grid[headerIdx].forEach((h, i) => {
    const key = normaliseHeader(h);
    if (key && !header.has(key)) header.set(key, i);
  });

  const rows = grid
    .map((cells, i) => ({ cells, excelRow: offset + i + 1 }))
    .slice(headerIdx + 1)
    .filter((r) => !isBlankRow(r.cells));
  return { header, rows };
}

function missingColumns(t: Table, cols: readonly string[], sheet: string): string[] {
  return cols.filter((c) => !t.header.has(c)).map((c) => `Sheet '${sheet}' has no '${c}' column.`);
}

function cell(t: Table, cells: Cell[], col: string): Cell {
  const i = t.header.get(col);
  return i === undefined ? null : cells[i];
}

function readWorkbook(buf: Uint8Array): XLSX.WorkBook | null {
  // An .xlsx is a zip archive: it must start with "PK\x03\x04". This also stops
  // SheetJS from "helpfully" parsing CSV or text files as a spreadsheet.
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
    return null;
  }
  try {
    const wb = XLSX.read(buf, {
      type: "array",
      cellFormula: false,
      cellHTML: false,
      cellText: false,
      cellNF: true,
      sheetRows: MAX_ROWS,
    });
    return wb.SheetNames.length > 0 ? wb : null;
  } catch {
    return null;
  }
}

function parseGuests(ws: XLSX.WorkSheet | null, errors: string[]): GuestRow[] {
  if (!ws) {
    errors.push("Sheet 'Guests' is missing.");
    return [];
  }
  const t = readTable(ws);
  if (!t || t.rows.length === 0) {
    errors.push(MSG.noGuests);
    return [];
  }
  const missing = missingColumns(t, GUEST_COLS, "Guests");
  if (missing.length) {
    errors.push(...missing);
    return [];
  }

  const guests: GuestRow[] = [];
  const rowErrors: string[] = [];
  const hasPreferred = t.header.has("preferred_table_id");
  const hasGroup = t.header.has("group_label");
  for (const { cells, excelRow } of t.rows) {
    const guest_id = text(cell(t, cells, "guest_id"));
    const name = text(cell(t, cells, "name"));
    const email = cleanEmail(cell(t, cells, "email"));
    const vipRaw = cell(t, cells, "vip");

    if (!guest_id) {
      rowErrors.push(`Row ${excelRow} has no guest ID.`);
      continue;
    }
    const label = `Guest ${guest_id} (${name || `row ${excelRow}`})`;
    if (!name) rowErrors.push(`${label} has no name.`);
    if (!email) rowErrors.push(`${label} has no email.`);
    else if (!isEmail(email)) rowErrors.push(`${label} has an invalid email: '${email}'.`);
    const vip = toVip(vipRaw);
    if (vip === null) rowErrors.push(`${label} has VIP value '${text(vipRaw)}'. Use Yes or No.`);

    const g: GuestRow = { guest_id, name, email, vip: vip ?? false, position: guests.length };
    if (hasPreferred) g.preferred_table_id = text(cell(t, cells, "preferred_table_id")) || null;
    if (hasGroup) g.group_label = text(cell(t, cells, "group_label")) || null;
    guests.push(g);
  }

  const dupErrors: string[] = [];
  const seenIds = new Map<string, string>();
  for (const g of guests) {
    const k = g.guest_id.toLowerCase();
    if (seenIds.has(k)) dupErrors.push(`${seenIds.get(k)} appears twice.`);
    else seenIds.set(k, g.guest_id);
  }
  const seenEmails = new Map<string, string>();
  for (const g of guests) {
    if (!g.email) continue;
    const k = g.email.toLowerCase();
    const first = seenEmails.get(k);
    if (first) dupErrors.push(`Email ${g.email} appears twice (${first} and ${g.guest_id}).`);
    else seenEmails.set(k, g.guest_id);
  }

  errors.push(...rowErrors, ...dupErrors);
  return guests;
}

function parseEvent(
  ws: XLSX.WorkSheet | null,
  errors: string[],
  warnings: string[],
  reportTo: ParseResult["reportTo"],
): EventInfo | null {
  if (!ws) {
    errors.push("Sheet 'Event' is missing.");
    return null;
  }
  const t = readTable(ws);
  if (!t || t.rows.length === 0) {
    errors.push(MSG.eventRows);
    return null;
  }

  // Read who to report to from the first row, even if the rest is wrong.
  const first = t.rows[0].cells;
  reportTo.event_id = text(cell(t, first, "event_id")) || null;
  const hostFirst = cleanEmail(cell(t, first, "host_email"));
  reportTo.host_email = isEmail(hostFirst) ? hostFirst : null;

  const missing = missingColumns(t, EVENT_COLS, "Event");
  if (missing.length) {
    errors.push(...missing);
    return null;
  }
  if (t.rows.length > 1) {
    errors.push(MSG.eventRows);
    return null;
  }

  const before = errors.length;
  const event_id = text(cell(t, first, "event_id"));
  const event_name = text(cell(t, first, "event_name"));
  const host_email = hostFirst;
  const venue_capacity = toNumber(cell(t, first, "venue_capacity"));
  const reminder_gap_minutes = toNumber(cell(t, first, "reminder_gap_minutes"));
  const rsvp_window_minutes = toNumber(cell(t, first, "rsvp_window_minutes"));

  if (!event_id) errors.push(MSG.noEventId);
  if (!event_name) errors.push(MSG.noEventName);
  if (!host_email) errors.push(MSG.noHost);
  else if (!isEmail(host_email)) errors.push(`The host email '${host_email}' is not a valid email address.`);
  if (!Number.isInteger(venue_capacity) || venue_capacity <= 0) errors.push(MSG.capacity);
  const gapOk = Number.isFinite(reminder_gap_minutes) && reminder_gap_minutes > 0;
  const windowOk = Number.isFinite(rsvp_window_minutes) && rsvp_window_minutes > 0;
  if (!gapOk) errors.push(MSG.gap);
  if (!windowOk) errors.push(MSG.window);

  if (windowOk && rsvp_window_minutes > 120) warnings.push(MSG.longWindow);
  if (gapOk && windowOk && reminder_gap_minutes >= rsvp_window_minutes) warnings.push(MSG.gapNotShorter);

  if (errors.length > before) return null;
  return { event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes };
}

// ---------------------------------------------------------------------------------------------
// Optional, enhanced-workbook sheets. Every problem here becomes a VenueIssue (or a warning),
// never an error: the live flow never depends on these sheets.
// ---------------------------------------------------------------------------------------------

type OptionalParts = Pick<ParseResult, "extras" | "venue" | "demo_replies" | "venueIssues" | "demoIssues">;

function emptyOptional(): OptionalParts {
  return {
    extras: { venue_name: null, event_type: null, event_start_local: null, timezone: null },
    venue: null,
    demo_replies: [],
    venueIssues: [],
    demoIssues: [],
  };
}

const EPS = 1e-6;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const mkIssue = (sheet: string, row: number | null, field: string | null, problem: string, fix: string): VenueIssue => ({
  sheet,
  row,
  field,
  problem,
  fix,
});

/** Like findSheet, but also treats spaces and hyphens as underscores ("Venue Layout" = "Venue_Layout"). */
function findOptionalSheet(wb: XLSX.WorkBook, name: string): XLSX.WorkSheet | null {
  const norm = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const actual = wb.SheetNames.find((n) => norm(n) === norm(name));
  return actual ? wb.Sheets[actual] : null;
}

function isBlank(v: Cell): boolean {
  return text(v) === "";
}

/** Reads a table from an optional sheet, or null if the sheet is absent or has no header. */
function optionalTable(wb: XLSX.WorkBook, name: string): Table | null {
  const ws = findOptionalSheet(wb, name);
  return ws ? readTable(ws) : null;
}

/** Records one issue per missing required column. Returns true when every column is there. */
function needColumns(t: Table, cols: readonly string[], sheet: string, issues: VenueIssue[]): boolean {
  let ok = true;
  for (const c of cols) {
    if (t.header.has(c)) continue;
    ok = false;
    issues.push(
      mkIssue(
        sheet,
        null,
        c,
        `Sheet '${sheet}' has no '${c}' column.`,
        `Add a column headed '${c}' to the '${sheet}' sheet, or delete the sheet to continue without it.`,
      ),
    );
  }
  return ok;
}

function formatDateParts(y: number, mo: number, d: number, H: number, M: number, withTime: boolean): string {
  const date = `${d} ${MONTHS[mo - 1] ?? "?"} ${y}`;
  if (!withTime) return date;
  const h12 = H % 12 === 0 ? 12 : H % 12;
  return `${date}, ${h12}:${String(M).padStart(2, "0")} ${H < 12 ? "AM" : "PM"}`;
}

/** The host's text as written; a real Excel date cell becomes e.g. "10 Dec 2026, 7:00 PM". */
function readStartLocal(ws: XLSX.WorkSheet, t: Table, excelRow: number, cells: Cell[]): string | null {
  const col = t.header.get("event_start_local");
  if (col === undefined) return null;
  const startCol = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]).s.c : 0;
  const c = ws[XLSX.utils.encode_cell({ r: excelRow - 1, c: col + startCol })] as XLSX.CellObject | undefined;
  if (c) {
    if (c.t === "d" && c.v instanceof Date && !Number.isNaN(c.v.getTime())) {
      const d = c.v;
      const hasTime = d.getUTCHours() !== 0 || d.getUTCMinutes() !== 0;
      return formatDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), hasTime);
    }
    if (c.t === "n" && typeof c.v === "number" && typeof c.z === "string" && XLSX.SSF.is_date(c.z)) {
      const p = XLSX.SSF.parse_date_code(c.v);
      if (p && p.y > 0) {
        // Round to the nearest minute (Excel stores times as fractions of a day).
        const total = p.H * 60 + p.M + (p.S >= 30 ? 1 : 0);
        const H = Math.floor(total / 60) % 24;
        const M = total % 60;
        return formatDateParts(p.y, p.m, p.d, H, M, p.H !== 0 || p.M !== 0 || p.S !== 0);
      }
    }
  }
  return text(cell(t, cells, "event_start_local")) || null;
}

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseExtras(wb: XLSX.WorkBook, warnings: string[]): EventExtras {
  const extras = emptyOptional().extras;
  const ws = findSheet(wb, "Event");
  const t = ws ? readTable(ws) : null;
  if (!ws || !t || t.rows.length === 0) return extras;
  const { cells, excelRow } = t.rows[0];
  extras.venue_name = text(cell(t, cells, "venue_name")) || null;
  extras.event_type = text(cell(t, cells, "event_type")) || null;
  extras.event_start_local = readStartLocal(ws, t, excelRow, cells);
  extras.timezone = text(cell(t, cells, "timezone")) || null;
  if (extras.timezone && !validTimeZone(extras.timezone)) {
    warnings.push(
      `The time zone '${extras.timezone}' is not a recognised time zone name, so it will be ignored. Use a name like Asia/Kolkata.`,
    );
  }
  return extras;
}

// ---- Tables ----------------------------------------------------------------------------------

function toShape(v: Cell): TableShape | null {
  const s = text(v).toLowerCase().replace(/[\s_-]+/g, "");
  if (s === "round") return "round";
  if (s === "rectangular" || s === "rectangle" || s === "rect") return "rectangular";
  if (s === "square") return "square";
  if (s === "oval") return "oval";
  return null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Sensible table-top sizes (metres) that keep every chair fitting, used when the host leaves them blank. */
function defaultDims(shape: TableShape, capacity: number): { w: number; d: number } {
  switch (shape) {
    case "round": {
      const diameter = round2(1.2 + 0.1 * capacity);
      return { w: diameter, d: diameter };
    }
    case "rectangular":
      return { w: round2(0.6 * Math.ceil(capacity / 2) + 0.3), d: 1.0 };
    case "square": {
      const side = round2(Math.max(1.0, 0.6 * Math.ceil(capacity / 4) + 0.3));
      return { w: side, d: side };
    }
    case "oval":
      return { w: round2(0.6 * Math.ceil(capacity / 2) + 0.6), d: 1.2 };
  }
}

/** Number cell that may be blank. null = blank, NaN = present but not a number. */
function optNumber(v: Cell): number | null {
  return isBlank(v) ? null : toNumber(v);
}

type ParsedTables = {
  tables: VenueTable[];
  /** lower-cased table_id -> { canonical id, Excel row }, for every table row with an id. */
  known: Map<string, { id: string; row: number }>;
  /** false when the Tables sheet could not be read at all (missing columns). */
  usable: boolean;
};

function parseTables(t: Table | null, issues: VenueIssue[]): ParsedTables {
  const S = "Tables";
  const out: ParsedTables = { tables: [], known: new Map(), usable: false };
  if (!t || t.rows.length === 0) return out;
  if (!needColumns(t, ["table_id", "shape", "capacity", "center_x_m", "center_y_m"], S, issues)) return out;
  out.usable = true;

  for (const { cells, excelRow } of t.rows) {
    const table_id = text(cell(t, cells, "table_id"));
    if (!table_id) {
      issues.push(mkIssue(S, excelRow, "table_id", "This table has no table_id.", "Give every table a unique table_id such as T01."));
      continue;
    }
    const key = table_id.toLowerCase();
    const prev = out.known.get(key);
    let bad = false;
    if (prev) {
      bad = true;
      issues.push(
        mkIssue(
          S,
          excelRow,
          "table_id",
          `Table ID '${table_id}' is used twice (first on row ${prev.row}).`,
          "Give each table its own table_id, or delete the duplicate row.",
        ),
      );
    } else {
      out.known.set(key, { id: table_id, row: excelRow });
    }

    const shapeRaw = cell(t, cells, "shape");
    const shape = toShape(shapeRaw);
    if (!shape) {
      bad = true;
      issues.push(
        mkIssue(
          S,
          excelRow,
          "shape",
          isBlank(shapeRaw) ? `Table ${table_id} has no shape.` : `Table ${table_id} has the shape '${text(shapeRaw)}', which is not one of the allowed shapes.`,
          "Use one of: round, rectangular, square, oval.",
        ),
      );
    }

    const capacity = toNumber(cell(t, cells, "capacity"));
    if (!Number.isFinite(capacity) || capacity <= 0) {
      bad = true;
      issues.push(
        mkIssue(S, excelRow, "capacity", `Table ${table_id} has a capacity that is blank, not a number, or not above zero.`, "Enter the number of chairs as a whole number, for example 6."),
      );
    } else if (!Number.isInteger(capacity)) {
      bad = true;
      issues.push(
        mkIssue(S, excelRow, "capacity", `Table ${table_id} has a capacity of ${capacity}, which is not a whole number.`, "Enter the number of chairs as a whole number, for example 6."),
      );
    }

    const cx = toNumber(cell(t, cells, "center_x_m"));
    const cy = toNumber(cell(t, cells, "center_y_m"));
    if (!Number.isFinite(cx)) {
      bad = true;
      issues.push(mkIssue(S, excelRow, "center_x_m", `Table ${table_id} has no usable centre position (center_x_m is blank or not a number).`, "Enter the table's centre as a number of metres from the left wall."));
    }
    if (!Number.isFinite(cy)) {
      bad = true;
      issues.push(mkIssue(S, excelRow, "center_y_m", `Table ${table_id} has no usable centre position (center_y_m is blank or not a number).`, "Enter the table's centre as a number of metres from the top wall."));
    }

    const dims: Record<"width_m" | "depth_m", number | null> = { width_m: null, depth_m: null };
    for (const f of ["width_m", "depth_m"] as const) {
      const v = optNumber(cell(t, cells, f));
      if (v !== null && (!Number.isFinite(v) || v <= 0)) {
        bad = true;
        issues.push(mkIssue(S, excelRow, f, `Table ${table_id} has a ${f} that is not a number above zero.`, `Enter ${f} in metres (for example 1.8), or leave it blank to use a default size.`));
      } else {
        dims[f] = v;
      }
    }
    const rotRaw = optNumber(cell(t, cells, "rotation_deg"));
    if (rotRaw !== null && !Number.isFinite(rotRaw)) {
      bad = true;
      issues.push(mkIssue(S, excelRow, "rotation_deg", `Table ${table_id} has a rotation_deg that is not a number.`, "Enter the rotation in degrees (for example 0 or 45), or leave it blank."));
    }

    if (bad || !shape) continue;
    const def = defaultDims(shape, capacity);
    let { width_m, depth_m } = dims;
    if (shape === "round" || shape === "square") {
      width_m = width_m ?? depth_m ?? def.w;
      depth_m = depth_m ?? width_m;
    } else {
      width_m = width_m ?? def.w;
      depth_m = depth_m ?? def.d;
    }
    const label = text(cell(t, cells, "table_label"));
    out.tables.push({
      table_id,
      table_label: label || table_id,
      shape,
      capacity,
      center_x_m: cx,
      center_y_m: cy,
      width_m: width_m as number,
      depth_m: depth_m as number,
      rotation_deg: rotRaw ?? 0,
    });
  }
  return out;
}

// ---- Seats -----------------------------------------------------------------------------------

function parseSeats(
  t: Table | null,
  tables: ParsedTables,
  tablesSheetPresent: boolean,
  guestIds: Map<string, string>,
  issues: VenueIssue[],
): PlannedSeat[] {
  const S = "Seats";
  const seats: PlannedSeat[] = [];
  if (!t || t.rows.length === 0) return seats;
  if (!needColumns(t, ["seat_id", "table_id", "seat_number"], S, issues)) return seats;

  if (!tablesSheetPresent || (tables.usable && tables.known.size === 0)) {
    issues.push(
      mkIssue(
        S,
        null,
        "table_id",
        "The Seats sheet is there but there is no usable Tables sheet, so the seats cannot be placed at any table.",
        "Add a 'Tables' sheet listing every table, or delete the Seats sheet to continue without the layout.",
      ),
    );
  }

  const seenSeatIds = new Map<string, number>();
  const seenNumbers = new Map<string, number>(); // `${table}|${n}` -> row
  const seenPlanned = new Map<string, number>(); // `${guest}|${index}` -> row
  const countByTable = new Map<string, number>();
  const hasGuestCol = t.header.has("planned_guest_id");
  const hasIndexCol = t.header.has("party_member_index");

  for (const { cells, excelRow } of t.rows) {
    const seat_id = text(cell(t, cells, "seat_id"));
    const tableRaw = text(cell(t, cells, "table_id"));
    if (!seat_id) {
      issues.push(mkIssue(S, excelRow, "seat_id", "This seat has no seat_id.", "Give every seat a unique seat_id such as T01-S01."));
    } else {
      const prev = seenSeatIds.get(seat_id.toLowerCase());
      if (prev !== undefined) {
        issues.push(mkIssue(S, excelRow, "seat_id", `Seat ID '${seat_id}' is used twice (first on row ${prev}).`, "Give each seat its own seat_id, or delete the duplicate row."));
      } else seenSeatIds.set(seat_id.toLowerCase(), excelRow);
    }

    // Table reference
    let canonicalTable = tableRaw;
    if (!tableRaw) {
      issues.push(mkIssue(S, excelRow, "table_id", `Seat ${seat_id || `on row ${excelRow}`} has no table_id.`, "Enter the table_id from the Tables sheet that this seat belongs to."));
    } else if (tables.usable && tables.known.size > 0) {
      const k = tables.known.get(tableRaw.toLowerCase());
      if (!k) {
        issues.push(
          mkIssue(S, excelRow, "table_id", `Seat ${seat_id || `on row ${excelRow}`} refers to table '${tableRaw}', which is not in the Tables sheet.`, "Use a table_id that exists on the Tables sheet, or add that table there."),
        );
      } else {
        canonicalTable = k.id;
        countByTable.set(k.id.toLowerCase(), (countByTable.get(k.id.toLowerCase()) ?? 0) + 1);
      }
    }

    // Seat number
    const nRaw = toNumber(cell(t, cells, "seat_number"));
    let seat_number = 0;
    if (!Number.isInteger(nRaw) || nRaw < 1) {
      issues.push(mkIssue(S, excelRow, "seat_number", `Seat ${seat_id || `on row ${excelRow}`} has a seat_number that is not a whole number of 1 or more.`, "Number the seats at each table 1, 2, 3 and so on."));
    } else {
      seat_number = nRaw;
      const nk = `${canonicalTable.toLowerCase()}|${nRaw}`;
      const prev = seenNumbers.get(nk);
      if (prev !== undefined && tableRaw) {
        issues.push(mkIssue(S, excelRow, "seat_number", `Seat number ${nRaw} is used twice at table ${canonicalTable} (first on row ${prev}).`, "Give each seat at a table its own seat_number."));
      } else seenNumbers.set(nk, excelRow);
    }

    // Planned guest
    let planned: string | null = null;
    let index: number | null = null;
    const gRaw = hasGuestCol ? text(cell(t, cells, "planned_guest_id")) : "";
    if (gRaw) {
      const g = guestIds.get(gRaw.toLowerCase());
      if (!g) {
        issues.push(mkIssue(S, excelRow, "planned_guest_id", `Seat ${seat_id || `on row ${excelRow}`} is planned for '${gRaw}', who is not on the Guests sheet.`, "Use a guest_id from the Guests sheet, or leave planned_guest_id blank for an unplanned seat."));
      } else {
        planned = g;
        const iRaw = hasIndexCol ? cell(t, cells, "party_member_index") : null;
        const iNum = isBlank(iRaw) ? 0 : toNumber(iRaw);
        if (!Number.isInteger(iNum) || iNum < 0) {
          issues.push(mkIssue(S, excelRow, "party_member_index", `Seat ${seat_id || `on row ${excelRow}`} has a party_member_index of '${text(iRaw)}', which is not a whole number of 0 or more.`, "Use 0 for the invited guest, 1 for the first person they bring, and so on."));
        } else {
          index = iNum;
          const pk = `${g.toLowerCase()}|${iNum}`;
          const prev = seenPlanned.get(pk);
          if (prev !== undefined) {
            issues.push(mkIssue(S, excelRow, "planned_guest_id", `Guest ${g} (party member ${iNum}) is planned for two seats (first on row ${prev}).`, "Plan each person for one seat only: change the party_member_index or clear one of the seats."));
          } else seenPlanned.set(pk, excelRow);
        }
      }
    } else if (hasIndexCol && !isBlank(cell(t, cells, "party_member_index"))) {
      const iNum = toNumber(cell(t, cells, "party_member_index"));
      if (!Number.isInteger(iNum) || iNum < 0) {
        issues.push(mkIssue(S, excelRow, "party_member_index", `Seat ${seat_id || `on row ${excelRow}`} has a party_member_index of '${text(cell(t, cells, "party_member_index"))}', which is not a whole number of 0 or more.`, "Use 0 for the invited guest, 1 for the first person they bring, or leave it blank."));
      }
    }

    seats.push({ seat_id, table_id: canonicalTable, seat_number, planned_guest_id: planned, party_member_index: index });
  }

  // Seats must reconcile with the table's capacity whenever a table lists any seats.
  if (tables.usable) {
    for (const tb of tables.tables) {
      const n = countByTable.get(tb.table_id.toLowerCase());
      if (n === undefined) continue;
      const row = tables.known.get(tb.table_id.toLowerCase())?.row ?? null;
      if (n !== tb.capacity) {
        issues.push(
          mkIssue(
            "Tables",
            row,
            "capacity",
            `Table ${tb.table_id} has a capacity of ${tb.capacity}, but the Seats sheet lists ${n} seat${n === 1 ? "" : "s"} for it.`,
            "Make the capacity equal to the number of seat rows for this table (add or remove seat rows, or change the capacity).",
          ),
        );
      }
      for (const s of seats) {
        if (s.table_id.toLowerCase() === tb.table_id.toLowerCase() && s.seat_number > tb.capacity) {
          issues.push(mkIssue(S, null, "seat_number", `Seat ${s.seat_id} has seat_number ${s.seat_number}, higher than table ${tb.table_id}'s capacity of ${tb.capacity}.`, "Number the seats 1 up to the table's capacity."));
        }
      }
    }
  }
  return seats;
}

// ---- Venue layout ----------------------------------------------------------------------------

function toElementType(v: Cell): ElementType {
  const s = text(v).toLowerCase().replace(/[\s_-]+/g, "");
  switch (s) {
    case "room": return "room";
    case "stage": return "stage";
    case "entrance": return "entrance";
    case "buffet": return "buffet";
    case "aisle": return "aisle";
    case "bar": return "bar";
    case "dancefloor": return "dance_floor";
    default: return "other";
  }
}

const TYPE_NAMES: Record<ElementType, string> = {
  room: "Room",
  stage: "Stage",
  entrance: "Entrance",
  buffet: "Buffet",
  aisle: "Aisle",
  bar: "Bar",
  dance_floor: "Dance floor",
  other: "Other",
};

type ParsedLayout = { elements: VenueElement[]; rows: Map<string, number> };

function parseLayout(t: Table | null, issues: VenueIssue[]): ParsedLayout {
  const S = "Venue_Layout";
  const out: ParsedLayout = { elements: [], rows: new Map() };
  if (!t || t.rows.length === 0) return out;
  if (!needColumns(t, ["element_id", "element_type", "x_m", "y_m", "width_m", "depth_m"], S, issues)) return out;

  const seen = new Map<string, number>();
  for (const { cells, excelRow } of t.rows) {
    const element_id = text(cell(t, cells, "element_id"));
    let bad = false;
    if (!element_id) {
      bad = true;
      issues.push(mkIssue(S, excelRow, "element_id", "This layout element has no element_id.", "Give every element a unique element_id such as V01."));
    } else {
      const prev = seen.get(element_id.toLowerCase());
      if (prev !== undefined) {
        bad = true;
        issues.push(mkIssue(S, excelRow, "element_id", `Element ID '${element_id}' is used twice (first on row ${prev}).`, "Give each element its own element_id, or delete the duplicate row."));
      } else seen.set(element_id.toLowerCase(), excelRow);
    }
    const element_type = toElementType(cell(t, cells, "element_type"));
    const name = element_id || `row ${excelRow}`;
    const num = (f: string, positive: boolean): number => {
      const raw = cell(t, cells, f);
      const v = toNumber(raw);
      const isRoomOrigin = element_type === "room" && (f === "x_m" || f === "y_m") && isBlank(raw);
      if (isRoomOrigin) return 0;
      if (!Number.isFinite(v) || (positive && v <= 0)) {
        bad = true;
        issues.push(
          mkIssue(S, excelRow, f, positive ? `Element ${name} has a ${f} that is blank, not a number, or not above zero.` : `Element ${name} has a ${f} that is blank or not a number.`, `Enter ${f} as a number of metres${positive ? " above zero" : ""}.`),
        );
      }
      return v;
    };
    const x_m = num("x_m", false);
    const y_m = num("y_m", false);
    const width_m = num("width_m", true);
    const depth_m = num("depth_m", true);
    if (bad) continue;
    const label = text(cell(t, cells, "label"));
    out.elements.push({ element_id, element_type, label: label || TYPE_NAMES[element_type], x_m, y_m, width_m, depth_m });
    out.rows.set(element_id.toLowerCase(), excelRow);
  }
  return out;
}

// ---- Geometry ---------------------------------------------------------------------------------

type Geo =
  | { kind: "circle"; cx: number; cy: number; r: number }
  | { kind: "rect"; cx: number; cy: number; hw: number; hd: number; rot: number };

/** Conservative table-top shape: never bigger than the real table, so only clear overlaps are flagged. */
function geoOf(t: VenueTable): Geo {
  const rot = (t.rotation_deg * Math.PI) / 180;
  if (t.shape === "round") return { kind: "circle", cx: t.center_x_m, cy: t.center_y_m, r: Math.min(t.width_m, t.depth_m) / 2 };
  const k = t.shape === "oval" ? 0.7 : 1; // an oval's inscribed rectangle
  return { kind: "rect", cx: t.center_x_m, cy: t.center_y_m, hw: (t.width_m * k) / 2, hd: (t.depth_m * k) / 2, rot };
}

function circleRect(c: Extract<Geo, { kind: "circle" }>, r: Extract<Geo, { kind: "rect" }>): boolean {
  const cos = Math.cos(-r.rot);
  const sin = Math.sin(-r.rot);
  const dx = c.cx - r.cx;
  const dy = c.cy - r.cy;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  const nx = Math.max(-r.hw, Math.min(r.hw, lx));
  const ny = Math.max(-r.hd, Math.min(r.hd, ly));
  return Math.hypot(lx - nx, ly - ny) < c.r - EPS;
}

function rectRect(a: Extract<Geo, { kind: "rect" }>, b: Extract<Geo, { kind: "rect" }>): boolean {
  const axes = [a.rot, a.rot + Math.PI / 2, b.rot, b.rot + Math.PI / 2].map((t) => [Math.cos(t), Math.sin(t)]);
  const corners = (r: typeof a) =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const lx = sx * r.hw;
      const ly = sy * r.hd;
      return [r.cx + lx * Math.cos(r.rot) - ly * Math.sin(r.rot), r.cy + lx * Math.sin(r.rot) + ly * Math.cos(r.rot)];
    });
  const ca = corners(a);
  const cb = corners(b);
  for (const [ax, ay] of axes) {
    const pa = ca.map(([x, y]) => x * ax + y * ay);
    const pb = cb.map(([x, y]) => x * ax + y * ay);
    const overlap = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
    if (overlap <= EPS) return false; // a separating axis: not overlapping (touching is fine)
  }
  return true;
}

function tablesOverlap(a: VenueTable, b: VenueTable): boolean {
  const ga = geoOf(a);
  const gb = geoOf(b);
  if (ga.kind === "circle" && gb.kind === "circle") return Math.hypot(ga.cx - gb.cx, ga.cy - gb.cy) < ga.r + gb.r - EPS;
  if (ga.kind === "circle" && gb.kind === "rect") return circleRect(ga, gb);
  if (ga.kind === "rect" && gb.kind === "circle") return circleRect(gb, ga);
  return ga.kind === "rect" && gb.kind === "rect" && rectRect(ga, gb);
}

/** Half-width and half-height of the table top's axis-aligned bounding box. */
function halfExtents(t: VenueTable): { hx: number; hy: number } {
  const rot = (t.rotation_deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rot));
  const s = Math.abs(Math.sin(rot));
  const a = t.width_m / 2;
  const b = t.depth_m / 2;
  if (t.shape === "round") return { hx: Math.min(a, b), hy: Math.min(a, b) };
  if (t.shape === "oval") return { hx: Math.hypot(a * c, b * s), hy: Math.hypot(a * s, b * c) };
  return { hx: a * c + b * s, hy: a * s + b * c };
}

// ---- Demo replies -----------------------------------------------------------------------------

function parseDemoReplies(
  t: Table | null,
  guestIds: Map<string, string>,
  issues: VenueIssue[],
): DemoReply[] {
  const S = "Demo_Replies";
  const out: DemoReply[] = [];
  if (!t || t.rows.length === 0) return out;
  if (!needColumns(t, ["guest_id", "minutes_after_first_email", "reply_text"], S, issues)) return out;
  for (const { cells, excelRow } of t.rows) {
    const idRaw = text(cell(t, cells, "guest_id"));
    const g = guestIds.get(idRaw.toLowerCase());
    let bad = false;
    if (!g) {
      bad = true;
      issues.push(
        mkIssue(S, excelRow, "guest_id", idRaw ? `Guest '${idRaw}' is not on the Guests sheet.` : "This demo reply has no guest_id.", "Use a guest_id from the Guests sheet, or delete this row."),
      );
    }
    const minRaw = cell(t, cells, "minutes_after_first_email");
    const minutes = toNumber(minRaw);
    if (!Number.isFinite(minutes) || minutes < 0) {
      bad = true;
      issues.push(mkIssue(S, excelRow, "minutes_after_first_email", `The minutes value '${text(minRaw)}' is not a number of 0 or more.`, "Enter how many minutes after the first email this reply arrives, for example 5."));
    }
    const reply_text = text(cell(t, cells, "reply_text"));
    if (!reply_text) {
      bad = true;
      issues.push(mkIssue(S, excelRow, "reply_text", "This demo reply has no text.", "Type the reply the guest would send, or delete this row."));
    }
    if (!bad && g) out.push({ guest_id: g, minutes_after_first_email: minutes, reply_text });
  }
  return out;
}

// ---- Putting it together ----------------------------------------------------------------------

function parseOptional(wb: XLSX.WorkBook, event: EventInfo, guests: GuestRow[], warnings: string[]): OptionalParts {
  const out = emptyOptional();
  try {
    out.extras = parseExtras(wb, warnings);
  } catch {
    /* extras stay null */
  }
  try {
    const guestIds = new Map(guests.map((g) => [g.guest_id.toLowerCase(), g.guest_id]));
    parseVenue(wb, event, guestIds, out);
    out.demo_replies = parseDemoReplies(optionalTable(wb, "Demo_Replies"), guestIds, out.demoIssues);
  } catch {
    // An optional sheet must never break the live flow. Drop the venue, keep everything else.
    out.venue = null;
    out.venueIssues.push(
      mkIssue("Venue_Layout", null, null, "The venue sheets could not be read.", "Continue without the layout, or re-check the Tables, Seats and Venue_Layout sheets."),
    );
  }
  return out;
}

function parseVenue(wb: XLSX.WorkBook, event: EventInfo, guestIds: Map<string, string>, out: OptionalParts): void {
  const issues = out.venueIssues;
  const tablesSheet = findOptionalSheet(wb, "Tables");
  const seatsSheet = findOptionalSheet(wb, "Seats");
  const layoutSheet = findOptionalSheet(wb, "Venue_Layout");
  const tablesT = tablesSheet ? readTable(tablesSheet) : null;
  const seatsT = seatsSheet ? readTable(seatsSheet) : null;
  const layoutT = layoutSheet ? readTable(layoutSheet) : null;
  const hasTables = !!tablesT && tablesT.rows.length > 0;
  const hasSeats = !!seatsT && seatsT.rows.length > 0;
  const hasLayout = !!layoutT && layoutT.rows.length > 0;
  if (!hasTables && !hasSeats && !hasLayout) return;

  const tables = parseTables(tablesT, issues);
  const seats = parseSeats(seatsT, tables, hasTables, guestIds, issues);
  const layout = parseLayout(layoutT, issues);

  // Room
  const rooms = layout.elements.filter((e) => e.element_type === "room");
  const room = rooms[0] ?? null;
  for (const extra of rooms.slice(1)) {
    issues.push(mkIssue("Venue_Layout", layout.rows.get(extra.element_id.toLowerCase()) ?? null, "element_type", "There is more than one Room element.", "Keep one Room row (the room boundary) and change the others to another type."));
  }
  if (room && (Math.abs(room.x_m) > EPS || Math.abs(room.y_m) > EPS)) {
    issues.push(mkIssue("Venue_Layout", layout.rows.get(room.element_id.toLowerCase()) ?? null, "x_m", "The Room does not start at 0, 0 (the top-left corner).", "Set x_m and y_m of the Room row to 0 and measure everything else from that corner."));
  }

  // Inside the room?
  if (room) {
    for (const e of layout.elements) {
      if (e === room) continue;
      if (e.x_m < room.x_m - EPS || e.y_m < room.y_m - EPS || e.x_m + e.width_m > room.x_m + room.width_m + EPS || e.y_m + e.depth_m > room.y_m + room.depth_m + EPS) {
        issues.push(
          mkIssue("Venue_Layout", layout.rows.get(e.element_id.toLowerCase()) ?? null, "x_m", `${e.label} (${e.element_id}) sticks out of the room (${room.width_m} m by ${room.depth_m} m).`, "Move it inside the room or make it smaller; x_m and y_m are its top-left corner in metres."),
        );
      }
    }
    for (const tb of tables.tables) {
      const { hx, hy } = halfExtents(tb);
      if (tb.center_x_m - hx < room.x_m - EPS || tb.center_y_m - hy < room.y_m - EPS || tb.center_x_m + hx > room.x_m + room.width_m + EPS || tb.center_y_m + hy > room.y_m + room.depth_m + EPS) {
        issues.push(
          mkIssue("Tables", tables.known.get(tb.table_id.toLowerCase())?.row ?? null, "center_x_m", `Table ${tb.table_id} sticks out of the room (${room.width_m} m by ${room.depth_m} m).`, "Move its centre (center_x_m, center_y_m) inside the room, or make the table smaller."),
        );
      }
    }
  }

  // Overlapping tables
  for (let i = 0; i < tables.tables.length; i++) {
    for (let j = i + 1; j < tables.tables.length; j++) {
      const a = tables.tables[i];
      const b = tables.tables[j];
      if (tablesOverlap(a, b)) {
        issues.push(
          mkIssue("Tables", tables.known.get(b.table_id.toLowerCase())?.row ?? null, "center_x_m", `Table ${b.table_id} overlaps table ${a.table_id}.`, "Move one of them so the tables do not touch (change center_x_m / center_y_m)."),
        );
      }
    }
  }

  // Capacity must add up to the event's venue_capacity. Never change venue_capacity.
  if (tables.usable && tables.tables.length > 0) {
    const sum = tables.tables.reduce((n, t) => n + t.capacity, 0);
    if (sum !== event.venue_capacity) {
      issues.push(
        mkIssue(
          "Tables",
          null,
          "capacity",
          `The table capacities add up to ${sum}, but the Event sheet says venue_capacity is ${event.venue_capacity}. The app keeps ${event.venue_capacity} as the number of seats.`,
          "Change the table capacities so they add up to venue_capacity, or change venue_capacity on the Event sheet.",
        ),
      );
    }
  }

  if (issues.length > 0) return;
  const ex = out.extras;
  out.venue = {
    name: ex.venue_name ?? room?.label ?? null,
    room: room ? { width_m: room.width_m, depth_m: room.depth_m } : null,
    tables: tables.tables,
    seats,
    elements: layout.elements,
  };
}

/**
 * Read and validate a whole guest-list workbook. Never throws.
 * Every problem in the file is collected; nothing is usable unless `ok` is true.
 */
export function parseWorkbook(input: ArrayBuffer | Uint8Array): ParseResult {
  const reportTo: ParseResult["reportTo"] = { event_id: null, host_email: null };
  const fail = (errors: string[]): ParseResult => ({
    ok: false,
    event: null,
    guests: [],
    errors,
    warnings: [],
    reportTo,
    ...emptyOptional(),
  });

  try {
    const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
    const wb = readWorkbook(buf);
    if (!wb) return fail([MSG.notXlsx]);

    const errors: string[] = [];
    const warnings: string[] = [];
    const guests = parseGuests(findSheet(wb, "Guests"), errors);
    const event = parseEvent(findSheet(wb, "Event"), errors, warnings, reportTo);

    const unique = [...new Set(errors)];
    if (unique.length > 0 || !event) {
      return { ...fail(unique), warnings };
    }
    const optional = parseOptional(wb, event, guests, warnings);
    return { ok: true, event, guests, errors: [], warnings, reportTo, ...optional };
  } catch {
    return fail([MSG.notXlsx]);
  }
}
