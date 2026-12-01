import * as XLSX from "xlsx";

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

    guests.push({ guest_id, name, email, vip: vip ?? false, position: guests.length });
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
    return { ok: true, event, guests, errors: [], warnings, reportTo };
  } catch {
    return fail([MSG.notXlsx]);
  }
}
