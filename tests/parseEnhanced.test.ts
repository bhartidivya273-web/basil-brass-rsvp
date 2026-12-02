import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { parseWorkbook } from "@/lib/parseWorkbook";
import type { VenueIssue } from "@/lib/venue";
import { EVENT_HEADERS, GOOD_EVENT, GOOD_GUESTS, GUEST_HEADERS, goodWorkbook, makeWorkbook, type Cell } from "./helpers/makeWorkbook";

// ---- A small valid enhanced workbook, with per-sheet overrides --------------------------------
const GUESTS: Cell[][] = [
  ["guest_id", "name", "email", "vip", "preferred_table_id", "group_label"],
  ["G001", "Neha Joshi", "neha@example.com", "Yes", "T01", "Client team"],
  ["G002", "Arjun Mehta", "arjun@example.com", "No", "T01", ""],
  ["G003", "Priya Rao", "priya@example.com", "No", null, null],
];
const EVENT: Cell[][] = [
  [...EVENT_HEADERS, "venue_name", "event_type", "event_start_local", "timezone"],
  ["EV-10", "Dinner", 8, "host@example.com", 15, 45, "Orchid Hall", "Client dinner", "10 Dec 2026, 7 PM", "Asia/Kolkata"],
];
const TABLES: Cell[][] = [
  ["table_id", "table_label", "shape", "capacity", "center_x_m", "center_y_m", "width_m", "depth_m", "rotation_deg"],
  ["T01", "Orchid Round", "Round", 4, 3, 4, null, null, null],
  ["T02", "Long One", "rectangle", 4, 7, 4, 2, 1, 0],
];
const SEATS: Cell[][] = [
  ["seat_id", "table_id", "seat_number", "planned_guest_id", "party_member_index"],
  ["T01-S01", "T01", 1, "G001", 0],
  ["T01-S02", "T01", 2, "G001", 1],
  ["T01-S03", "T01", 3, "G002", 0],
  ["T01-S04", "T01", 4, null, null],
  ["T02-S01", "T02", 1, null, null],
  ["T02-S02", "T02", 2, null, null],
  ["T02-S03", "T02", 3, null, null],
  ["T02-S04", "T02", 4, null, null],
];
const LAYOUT: Cell[][] = [
  ["element_id", "element_type", "label", "x_m", "y_m", "width_m", "depth_m"],
  ["V01", "ROOM", "Orchid Hall", 0, 0, 10, 8],
  ["V02", "dance floor", "Floor", 4, 5, 2, 2],
  ["V03", "Photo Wall", "Photos", 0.2, 0.2, 1, 0.3],
];
const REPLIES: Cell[][] = [
  ["guest_id", "minutes_after_first_email", "reply_text"],
  ["G001", 5, "Yes please"],
  ["G002", 9, "No thanks"],
];

type Sheets = Partial<Record<"Guests" | "Event" | "Tables" | "Seats" | "Venue_Layout" | "Demo_Replies" | "Readme", Cell[][] | null>>;
const build = (over: Sheets = {}) =>
  makeWorkbook({
    Guests: GUESTS,
    Event: EVENT,
    Tables: TABLES,
    Seats: SEATS,
    Venue_Layout: LAYOUT,
    Demo_Replies: REPLIES,
    ...over,
  } as Record<string, Cell[][] | null>);

/** Copy of a sheet with one data cell replaced. `row` is the Excel row (header = row 1). */
function patch(rows: Cell[][], row: number, col: string, value: Cell): Cell[][] {
  const c = rows[0].indexOf(col);
  expect(c).toBeGreaterThanOrEqual(0);
  return rows.map((r, i) => (i === row - 1 ? r.map((v, j) => (j === c ? value : v)) : r));
}

/** Parse, then check the optional-sheet rule: ok stays true and the venue is dropped. */
function venueIssuesOf(buf: Uint8Array): VenueIssue[] {
  const r = parseWorkbook(buf);
  expect(r.errors).toEqual([]);
  expect(r.ok).toBe(true);
  expect(r.venue).toBeNull();
  return r.venueIssues;
}
const find = (issues: VenueIssue[], sheet: string, field: string | null) =>
  issues.find((i) => i.sheet === sheet && i.field === field);

describe("parseWorkbook: original workbook is unchanged", () => {
  it("has no venue, no extras, no replies and no issues", () => {
    const r = parseWorkbook(goodWorkbook());
    expect(r.ok).toBe(true);
    expect(r.venue).toBeNull();
    expect(r.extras).toEqual({ venue_name: null, event_type: null, event_start_local: null, timezone: null });
    expect(r.demo_replies).toEqual([]);
    expect(r.venueIssues).toEqual([]);
    expect(r.demoIssues).toEqual([]);
    expect(r.guests[0]).toEqual({ guest_id: "G001", name: "Neha Joshi", email: "neha.joshi@example.com", vip: true, position: 0 });
    expect("preferred_table_id" in r.guests[0]).toBe(false);
  });

  it("the real template and an unreadable file still behave the same", () => {
    const t = parseWorkbook(readFileSync("public/template.xlsx"));
    expect(t.ok).toBe(true);
    expect(t.venue).toBeNull();
    const bad = parseWorkbook(new Uint8Array(0));
    expect(bad.ok).toBe(false);
    expect(bad.venue).toBeNull();
    expect(bad.demo_replies).toEqual([]);
    expect(bad.venueIssues).toEqual([]);
  });
});

describe("parseWorkbook: full enhanced workbook", () => {
  const r = parseWorkbook(build());

  it("is valid with no issues", () => {
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.venueIssues).toEqual([]);
    expect(r.demoIssues).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("reads the optional guest columns (null when blank)", () => {
    expect(r.guests.map((g) => [g.preferred_table_id, g.group_label])).toEqual([
      ["T01", "Client team"],
      ["T01", null],
      [null, null],
    ]);
  });

  it("reads the event extras as written, and keeps the RSVP window separate", () => {
    expect(r.extras).toEqual({
      venue_name: "Orchid Hall",
      event_type: "Client dinner",
      event_start_local: "10 Dec 2026, 7 PM",
      timezone: "Asia/Kolkata",
    });
    expect(r.event?.rsvp_window_minutes).toBe(45);
    expect(r.event?.venue_capacity).toBe(8);
  });

  it("builds the venue with defaults filled in", () => {
    const v = r.venue!;
    expect(v.name).toBe("Orchid Hall");
    expect(v.room).toEqual({ width_m: 10, depth_m: 8 });
    expect(v.tables).toHaveLength(2);
    expect(v.tables[0]).toEqual({
      table_id: "T01", table_label: "Orchid Round", shape: "round", capacity: 4,
      center_x_m: 3, center_y_m: 4, width_m: 1.6, depth_m: 1.6, rotation_deg: 0,
    });
    expect(v.tables[1]).toMatchObject({ shape: "rectangular", width_m: 2, depth_m: 1 });
    expect(v.seats).toHaveLength(8);
    expect(v.seats[1]).toEqual({ seat_id: "T01-S02", table_id: "T01", seat_number: 2, planned_guest_id: "G001", party_member_index: 1 });
    expect(v.seats[3]).toEqual({ seat_id: "T01-S04", table_id: "T01", seat_number: 4, planned_guest_id: null, party_member_index: null });
    expect(v.elements.map((e) => [e.element_id, e.element_type])).toEqual([
      ["V01", "room"], ["V02", "dance_floor"], ["V03", "other"],
    ]);
  });

  it("reads demo replies in file order", () => {
    expect(r.demo_replies).toEqual([
      { guest_id: "G001", minutes_after_first_email: 5, reply_text: "Yes please" },
      { guest_id: "G002", minutes_after_first_email: 9, reply_text: "No thanks" },
    ]);
  });

  it("derives default table sizes for every shape", () => {
    const tables: Cell[][] = [
      TABLES[0],
      ["A", "", "round", 8, 2, 2, null, null, null],
      ["B", "", "rectangular", 8, 6, 2, null, null, null],
      ["C", "", "square", 8, 2, 6, null, null, null],
      ["D", "", "oval", 8, 6, 6, null, null, null],
      ["E", "", "round", 6, 9, 7, 2, null, 90],
    ];
    const parsed = parseWorkbook(build({ Tables: tables, Seats: null, Event: patch(EVENT, 2, "venue_capacity", 38) }));
    expect(parsed.venueIssues).toEqual([]);
    const v = parsed.venue!;
    const dims = v.tables.map((t) => [t.table_id, t.width_m, t.depth_m, t.rotation_deg]);
    expect(dims).toEqual([
      ["A", 2, 2, 0],
      ["B", 2.7, 1, 0],
      ["C", 1.5, 1.5, 0],
      ["D", 3, 1.2, 0],
      ["E", 2, 2, 90],
    ]);
    expect(v.tables[0].table_label).toBe("A"); // blank label falls back to the id
  });
});

describe("parseWorkbook: the enhanced fixture", () => {
  it("parses fixtures/enhanced-sample.xlsx with no issues", () => {
    const r = parseWorkbook(readFileSync("fixtures/enhanced-sample.xlsx"));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.guests).toHaveLength(10);
    expect(r.guests.filter((g) => g.vip)).toHaveLength(3);
    expect(r.guests[8]).toMatchObject({ guest_id: "G009", preferred_table_id: "T01", group_label: "Partners" });
    expect(r.event?.venue_capacity).toBe(12);
    expect(r.venue?.tables).toHaveLength(2);
    expect(r.venue?.tables.map((t) => [t.width_m, t.depth_m, t.rotation_deg])).toEqual([[1.8, 1.8, 0], [1.8, 1.8, 0]]);
    expect(r.venue?.seats).toHaveLength(12);
    expect(r.venue?.elements).toHaveLength(4);
    expect(r.venue?.room).toEqual({ width_m: 10, depth_m: 8 });
    expect(r.venue?.name).toBe("Orchid Hall");
    expect(r.demo_replies).toHaveLength(11);
    expect(r.demo_replies[2]).toEqual({
      guest_id: "G008", minutes_after_first_email: 9, reply_text: "Yes! We'll be four of us. One of us has a peanut allergy.",
    });
    expect(r.venueIssues).toEqual([]);
    expect(r.demoIssues).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.extras.event_start_local).toBe("10 Dec 2026, 7 PM");
    expect(r.extras.timezone).toBe("Asia/Kolkata");
    // The event start is not the RSVP deadline.
    expect(r.event?.rsvp_window_minutes).toBe(45);
    expect(r.event?.reminder_gap_minutes).toBe(15);
  });
});

describe("parseWorkbook: tolerance", () => {
  it("ignores header case, spacing, column order and extra columns in the optional sheets", () => {
    const tables: Cell[][] = [
      ["Notes", " CAPACITY ", "Table ID", "Shape", "Center X M", "center-y-m", "table_label"],
      ["hi", 4, "T01", " SQUARE ", 3, 4, "One"],
    ];
    const seats: Cell[][] = [
      ["Party_Member_Index", "SEAT NUMBER", "Planned Guest ID", "Table_ID", "Seat_ID", "extra"],
      [0, 1, "g001", "t01", "S1", "x"],
      [null, 2, null, "T01", "S2", ""],
      [null, 3, null, "T01", "S3", ""],
      [null, 4, null, "T01", "S4", ""],
    ];
    const r = parseWorkbook(build({ Tables: tables, Seats: seats, Event: patch(EVENT, 2, "venue_capacity", 4) }));
    expect(r.venueIssues).toEqual([]);
    expect(r.venue?.tables[0]).toMatchObject({ shape: "square", capacity: 4, table_label: "One" });
    expect(r.venue?.seats[0]).toMatchObject({ table_id: "T01", planned_guest_id: "G001", party_member_index: 0 });
  });

  it("accepts the Excel-style sheet name 'Venue Layout' and ignores Readme completely", () => {
    const wb = XLSX.utils.book_new();
    const add = (n: string, rows: Cell[][]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
    add("Guests", GUESTS);
    add("Event", EVENT);
    add("Venue Layout", LAYOUT);
    add("Readme", [["guest_id", "oops"], ["this is not data", "Tables: ignore"], [null, "venue_capacity=1"]]);
    const r = parseWorkbook(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer));
    expect(r.ok).toBe(true);
    expect(r.venueIssues).toEqual([]);
    expect(r.venue?.elements).toHaveLength(3);
    expect(r.venue?.tables).toEqual([]);
  });

  it("accepts Venue_Layout on its own, and Tables without Seats", () => {
    const only = parseWorkbook(build({ Tables: null, Seats: null, Demo_Replies: null }));
    expect(only.venueIssues).toEqual([]);
    expect(only.venue?.tables).toEqual([]);
    expect(only.venue?.elements).toHaveLength(3);
    const noSeats = parseWorkbook(build({ Seats: null }));
    expect(noSeats.venueIssues).toEqual([]);
    expect(noSeats.venue?.seats).toEqual([]);
  });

  it("allows a layout with no Room element (room is null) and names the venue from the Event sheet", () => {
    const layout = LAYOUT.filter((_, i) => i !== 1);
    const r = parseWorkbook(build({ Tables: null, Seats: null, Venue_Layout: layout }));
    expect(r.venueIssues).toEqual([]);
    expect(r.venue?.room).toBeNull();
    expect(r.venue?.name).toBe("Orchid Hall");
  });

  it("takes the venue name from the Room label when the Event sheet has none", () => {
    const r = parseWorkbook(build({ Event: [EVENT_HEADERS, ["EV-10", "Dinner", 8, "host@example.com", 15, 45]] }));
    expect(r.venueIssues).toEqual([]);
    expect(r.venue?.name).toBe("Orchid Hall");
    expect(r.extras.event_type).toBeNull();
  });

  it("ignores optional sheets that are empty or header-only", () => {
    const r = parseWorkbook(build({ Tables: [TABLES[0]], Seats: [], Venue_Layout: [], Demo_Replies: [REPLIES[0]] }));
    expect(r.ok).toBe(true);
    expect(r.venue).toBeNull();
    expect(r.venueIssues).toEqual([]);
    expect(r.demo_replies).toEqual([]);
  });
});

describe("parseWorkbook: event extras", () => {
  it("formats a real Excel date cell", () => {
    const wb = XLSX.utils.book_new();
    // 10 Dec 2026, 19:00 as an Excel serial number with a date format (independent of the machine's time zone).
    const serial = (Date.UTC(2026, 11, 10, 19, 0, 0) - Date.UTC(1899, 11, 30)) / 86400000;
    const ws = XLSX.utils.aoa_to_sheet([[...EVENT_HEADERS, "event_start_local"], [...GOOD_EVENT, serial]]);
    ws[XLSX.utils.encode_cell({ r: 1, c: EVENT_HEADERS.length })].z = "d mmm yyyy, h:mm AM/PM";
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([GUEST_HEADERS, ...GOOD_GUESTS]), "Guests");
    XLSX.utils.book_append_sheet(wb, ws, "Event");
    const buf = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const r = parseWorkbook(buf);
    expect(r.ok).toBe(true);
    expect(r.extras.event_start_local).toBe("10 Dec 2026, 7:00 PM");
    expect(r.event?.rsvp_window_minutes).toBe(45);
  });

  it("warns (never errors) about a timezone that is not a real IANA zone", () => {
    const r = parseWorkbook(build({ Event: patch(EVENT, 2, "timezone", "Mars/Olympus") }));
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("Mars/Olympus");
    expect(r.extras.timezone).toBe("Mars/Olympus");
  });
});

describe("parseWorkbook: venue issues never block the live flow", () => {
  it("duplicate table_id", () => {
    const tables = patch(TABLES, 3, "table_id", "t01");
    const i = find(venueIssuesOf(build({ Tables: tables })), "Tables", "table_id");
    expect(i).toMatchObject({ row: 3 });
    expect(i?.problem).toContain("twice");
    expect(i?.problem).toContain("row 2");
    expect(i?.fix.length).toBeGreaterThan(10);
  });

  it("duplicate seat_id", () => {
    const seats = patch(SEATS, 4, "seat_id", "T01-S01");
    const i = find(venueIssuesOf(build({ Seats: seats })), "Seats", "seat_id");
    expect(i).toMatchObject({ row: 4 });
    expect(i?.problem).toContain("T01-S01");
  });

  it("Seats row referencing an unknown table", () => {
    const seats = patch(SEATS, 5, "table_id", "T99");
    const issues = venueIssuesOf(build({ Seats: seats }));
    expect(find(issues, "Seats", "table_id")).toMatchObject({ row: 5 });
    expect(find(issues, "Seats", "table_id")?.problem).toContain("T99");
  });

  it("planned_guest_id not in Guests", () => {
    const seats = patch(SEATS, 5, "planned_guest_id", "G404");
    const i = find(venueIssuesOf(build({ Seats: seats })), "Seats", "planned_guest_id");
    expect(i).toMatchObject({ row: 5 });
    expect(i?.problem).toContain("G404");
  });

  it.each([[-1], [1.5], ["two"]])("party_member_index %j", (v) => {
    const seats = patch(SEATS, 3, "party_member_index", v);
    const i = find(venueIssuesOf(build({ Seats: seats })), "Seats", "party_member_index");
    expect(i).toMatchObject({ row: 3 });
    expect(i?.fix).toContain("0");
  });

  it("duplicate seat_number within a table", () => {
    const seats = patch(SEATS, 4, "seat_number", 1);
    const i = find(venueIssuesOf(build({ Seats: seats })), "Seats", "seat_number");
    expect(i).toMatchObject({ row: 4 });
    expect(i?.problem).toContain("twice");
  });

  it("two seats planned for the same guest and party member", () => {
    const seats = patch(patch(SEATS, 4, "planned_guest_id", "G001"), 4, "party_member_index", 0);
    const i = find(venueIssuesOf(build({ Seats: seats })), "Seats", "planned_guest_id");
    expect(i).toMatchObject({ row: 4 });
    expect(i?.problem).toContain("G001");
  });

  it.each([["hexagon"], [""]])("invalid shape %j", (v) => {
    const i = find(venueIssuesOf(build({ Tables: patch(TABLES, 2, "shape", v) })), "Tables", "shape");
    expect(i).toMatchObject({ row: 2 });
    expect(i?.fix).toContain("round");
  });

  it.each([["lots"], [0], [-4], [""]])("bad capacity %j", (v) => {
    const i = find(venueIssuesOf(build({ Tables: patch(TABLES, 2, "capacity", v) })), "Tables", "capacity" );
    expect(i).toMatchObject({ row: 2 });
  });

  it("capacity that is not a whole number", () => {
    const issues = venueIssuesOf(build({ Tables: patch(TABLES, 2, "capacity", 4.5) }));
    expect(issues.find((i) => i.field === "capacity" && i.row === 2)?.problem).toContain("whole number");
  });

  it.each([["width_m"], ["depth_m"]])("non-positive or non-numeric %s", (f) => {
    expect(find(venueIssuesOf(build({ Tables: patch(TABLES, 2, f, -1) })), "Tables", f)).toMatchObject({ row: 2 });
    expect(find(venueIssuesOf(build({ Tables: patch(TABLES, 2, f, "wide") })), "Tables", f)).toMatchObject({ row: 2 });
  });

  it("seat count not equal to the table's capacity", () => {
    const seats = SEATS.filter((_, i) => i !== 3); // drop T01-S03
    const issues = venueIssuesOf(build({ Seats: seats }));
    const i = issues.find((x) => x.sheet === "Tables" && x.field === "capacity" && x.row === 2);
    expect(i?.problem).toContain("capacity of 4");
    expect(i?.problem).toContain("3 seats");
  });

  it("table capacity differs from the seats listed (capacity too small)", () => {
    const issues = venueIssuesOf(build({ Tables: patch(TABLES, 3, "capacity", 3), Event: patch(EVENT, 2, "venue_capacity", 7) }));
    const i = issues.find((x) => x.sheet === "Tables" && x.row === 3 && x.field === "capacity");
    expect(i?.problem).toContain("lists 4 seats");
  });

  it("sum of capacities not equal to venue_capacity, and venue_capacity is never changed", () => {
    const r = parseWorkbook(build({ Event: patch(EVENT, 2, "venue_capacity", 20) }));
    expect(r.ok).toBe(true);
    expect(r.venue).toBeNull();
    expect(r.event?.venue_capacity).toBe(20);
    const i = find(r.venueIssues, "Tables", "capacity");
    expect(i?.row).toBeNull();
    expect(i?.problem).toContain("add up to 8");
    expect(i?.problem).toContain("20");
    expect(i?.fix).toContain("venue_capacity");
  });

  it("a layout element outside the room", () => {
    const layout = patch(LAYOUT, 3, "x_m", 9.5);
    const i = find(venueIssuesOf(build({ Venue_Layout: layout })), "Venue_Layout", "x_m");
    expect(i).toMatchObject({ row: 3 });
    expect(i?.problem).toContain("sticks out");
  });

  it("a table outside the room, including a rotated one", () => {
    const outside = find(venueIssuesOf(build({ Tables: patch(TABLES, 2, "center_x_m", 9.5) })), "Tables", "center_x_m");
    expect(outside).toMatchObject({ row: 2 });
    // The 2 x 1 table at x = 9.4 sticks out unrotated, but fits once rotated 90 degrees.
    const unrotated = patch(TABLES, 3, "center_x_m", 9.4);
    expect(find(venueIssuesOf(build({ Tables: unrotated })), "Tables", "center_x_m")).toMatchObject({ row: 3 });
    const rotated = patch(unrotated, 3, "rotation_deg", 90);
    expect(parseWorkbook(build({ Tables: rotated })).venueIssues).toEqual([]);
  });

  it("overlapping tables (clear overlaps only)", () => {
    const i = find(venueIssuesOf(build({ Tables: patch(TABLES, 3, "center_x_m", 3.5) })), "Tables", "center_x_m");
    expect(i).toMatchObject({ row: 3 });
    expect(i?.problem).toContain("overlaps");
    // Tables that only touch, or sit close together, are fine.
    const ok = parseWorkbook(build({ Tables: patch(TABLES, 3, "center_x_m", 5.1) }));
    expect(ok.venueIssues).toEqual([]);
  });

  it("a Seats sheet without a Tables sheet is an issue", () => {
    const r = parseWorkbook(build({ Tables: null }));
    expect(r.ok).toBe(true);
    expect(r.venue).toBeNull();
    const i = find(r.venueIssues, "Seats", "table_id");
    expect(i?.row).toBeNull();
    expect(i?.problem).toContain("no usable Tables sheet");
  });

  it("a required column missing from an optional sheet", () => {
    const tables = TABLES.map((r) => r.filter((_, i) => TABLES[0][i] !== "capacity"));
    const issues = venueIssuesOf(build({ Tables: tables }));
    expect(find(issues, "Tables", "capacity")?.problem).toBe("Sheet 'Tables' has no 'capacity' column.");
  });

  it("invalid element size and duplicate element_id", () => {
    const layout = patch(patch(LAYOUT, 4, "element_id", "V01"), 3, "width_m", 0);
    const issues = venueIssuesOf(build({ Venue_Layout: layout }));
    expect(find(issues, "Venue_Layout", "element_id")).toMatchObject({ row: 4 });
    expect(find(issues, "Venue_Layout", "width_m")).toMatchObject({ row: 3 });
  });

  it("every issue names a sheet, a plain problem and a fix", () => {
    const seats = patch(patch(SEATS, 5, "table_id", "T99"), 2, "planned_guest_id", "G404");
    const r = parseWorkbook(build({ Seats: seats, Tables: patch(TABLES, 2, "shape", "blob") }));
    expect(r.venueIssues.length).toBeGreaterThanOrEqual(3);
    for (const i of r.venueIssues) {
      expect(i.sheet).toMatch(/^(Tables|Seats|Venue_Layout)$/);
      expect(i.problem.length).toBeGreaterThan(10);
      expect(i.fix.length).toBeGreaterThan(10);
    }
  });

  it("issues in the optional sheets never touch the guests or the event", () => {
    const plain = parseWorkbook(build({ Tables: null, Seats: null, Venue_Layout: null, Demo_Replies: null }));
    const broken = parseWorkbook(build({ Tables: patch(TABLES, 2, "shape", "blob") }));
    expect(broken.guests).toEqual(plain.guests);
    expect(broken.event).toEqual(plain.event);
    expect(broken.ok).toBe(true);
  });
});

describe("parseWorkbook: Demo_Replies", () => {
  it("unknown guest and non-numeric minutes go to demoIssues, not venueIssues", () => {
    const replies: Cell[][] = [
      REPLIES[0],
      ["G001", 5, "ok"],
      ["G404", 6, "who am i"],
      ["G002", "soon", "later"],
      ["g002", 9, "fine"],
    ];
    const r = parseWorkbook(build({ Demo_Replies: replies }));
    expect(r.ok).toBe(true);
    expect(r.venue).not.toBeNull();
    expect(r.venueIssues).toEqual([]);
    expect(r.demoIssues.map((i) => [i.sheet, i.row, i.field])).toEqual([
      ["Demo_Replies", 3, "guest_id"],
      ["Demo_Replies", 4, "minutes_after_first_email"],
    ]);
    for (const i of r.demoIssues) expect(i.fix.length).toBeGreaterThan(10);
    expect(r.demo_replies.map((d) => [d.guest_id, d.minutes_after_first_email])).toEqual([["G001", 5], ["G002", 9]]);
  });
});

describe("parseWorkbook: mandatory problems still error", () => {
  it("a bad Guests sheet fails even when the optional sheets are fine", () => {
    const guests = [GUESTS[0], ["G001", "Neha", "", "Yes", "T01", ""]];
    const r = parseWorkbook(build({ Guests: guests }));
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual(["Guest G001 (Neha) has no email."]);
    expect(r.venue).toBeNull();
    expect(r.demo_replies).toEqual([]);
    expect(r.venueIssues).toEqual([]);
    expect(r.extras.venue_name).toBeNull();
  });

  it("a bad Event sheet fails and does not crash", () => {
    const r = parseWorkbook(build({ Event: patch(EVENT, 2, "venue_capacity", "many") }));
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual(["Venue capacity must be a positive whole number."]);
    expect(r.venue).toBeNull();
  });

  it("an enhanced workbook missing a mandatory sheet fails", () => {
    const r = parseWorkbook(build({ Event: null }));
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual(["Sheet 'Event' is missing."]);
  });
});
