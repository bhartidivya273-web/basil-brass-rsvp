import * as XLSX from "xlsx";

export type Cell = string | number | boolean | null;

export const GUEST_HEADERS = ["guest_id", "name", "email", "vip"];
export const EVENT_HEADERS = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
];

export const GOOD_GUESTS: Cell[][] = [
  ["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"],
  ["G002", "Arjun Mehta", "arjun.mehta@example.com", "No"],
  ["G003", "Priya Rao", "priya.rao@example.com", "no"],
];
export const GOOD_EVENT: Cell[] = ["EV-01", "Annual Client Dinner", 60, "host@example.com", 15, 45];

/** Build an .xlsx in memory. Pass `null` for a sheet to leave it out. */
export function makeWorkbook(sheets: Record<string, Cell[][] | null>): Uint8Array<ArrayBuffer> {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    if (rows === null) continue;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  if (wb.SheetNames.length === 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "Sheet1");
  }
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

/** A valid workbook, with optional overrides per sheet. */
export function goodWorkbook(
  opts: { guests?: Cell[][] | null; event?: Cell[][] | null; extra?: Record<string, Cell[][]> } = {},
): Uint8Array<ArrayBuffer> {
  return makeWorkbook({
    Guests: opts.guests === undefined ? [GUEST_HEADERS, ...GOOD_GUESTS] : opts.guests,
    Event: opts.event === undefined ? [EVENT_HEADERS, GOOD_EVENT] : opts.event,
    ...(opts.extra ?? {}),
  });
}

/** The event row with one column replaced. */
export function eventWith(column: string, value: Cell): Cell[][] {
  const row = [...GOOD_EVENT];
  row[EVENT_HEADERS.indexOf(column)] = value;
  return [EVENT_HEADERS, row];
}
