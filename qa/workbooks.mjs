// Test workbooks, built from scratch for the QA harness. This file does not import any app code:
// the harness only knows the public input format (BUILD_SPEC section 4), like an outside tester.
import * as XLSX from "xlsx";

export const GUEST_COLS = ["guest_id", "name", "email", "vip"];
export const EVENT_COLS = ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"];

const GUESTS = [
  ["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"],
  ["G002", "Arjun Mehta", "arjun.mehta@example.com", "No"],
  ["G003", "Priya Rao", "priya.rao@example.com", "No"],
];
const EVENT = ["EV-QA", "QA Dinner", 60, "qa-host@example.com", 15, 45];

function book(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    if (rows) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return Buffer.from(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

const withEvent = (col, value) => {
  const row = [...EVENT];
  row[EVENT_COLS.indexOf(col)] = value;
  return [EVENT_COLS, row];
};

const wb = ({ g = [GUEST_COLS, ...GUESTS], e = [EVENT_COLS, EVENT] } = {}) => book({ Guests: g, Event: e });

/** A valid workbook with the addresses given (used only when side effects are allowed). */
export function validWorkbook({ guestEmail, hostEmail, eventId = "EV-QA" }) {
  return book({
    Guests: [
      GUEST_COLS,
      ["G001", "QA Guest One", guestEmail, "Yes"],
      ["G002", "QA Guest Two", guestEmail.replace("@", "+two@"), "No"],
    ],
    Event: [EVENT_COLS, [eventId, "QA Dinner", 5, hostEmail, 15, 45]],
  });
}

/** One broken workbook per validation rule (BUILD_SPEC section 5). */
export const BAD = {
  "not-xlsx": () => Buffer.from("guest_id,name,email,vip\nG001,Neha,neha@example.com,Yes\n"),
  "empty-file": () => Buffer.alloc(0),
  "missing-guests-sheet": () => book({ Event: [EVENT_COLS, EVENT] }),
  "missing-event-sheet": () => book({ Guests: [GUEST_COLS, ...GUESTS] }),
  "missing-column": () => wb({ e: [EVENT_COLS.filter((c) => c !== "host_email"), ["EV-QA", "QA Dinner", 60, 15, 45]] }),
  "empty-guest-list": () => wb({ g: [GUEST_COLS] }),
  "guest-email": () => wb({ g: [GUEST_COLS, ["G001", "Neha Joshi", "", "Yes"], ["G002", "Arjun Mehta", "arjun@", "No"]] }),
  "no-host-email": () => wb({ e: withEvent("host_email", "") }),
  "capacity": () => wb({ e: withEvent("venue_capacity", "sixty") }),
  "timers": () => wb({ e: [EVENT_COLS, ["EV-QA", "QA Dinner", 60, "qa-host@example.com", "", "two hours"]] }),
  "duplicates": () =>
    wb({ g: [GUEST_COLS, ...GUESTS, ["G001", "Neha Again", "other@example.com", "No"], ["G009", "Copy", "ARJUN.MEHTA@example.com", "No"]] }),
  "missing-id-or-name": () => wb({ g: [GUEST_COLS, ...GUESTS, ["", "No Id", "noid@example.com", "No"], ["G007", "", "noname@example.com", "No"]] }),
  "two-event-rows": () => wb({ e: [EVENT_COLS, EVENT, ["EV-QB", "Second", 30, "qa-host@example.com", 10, 30]] }),
  "vip-value": () => wb({ g: [GUEST_COLS, ["G001", "Neha Joshi", "neha.joshi@example.com", "maybe"]] }),
  /** A valid file: used to check the "email isn't set up" path on a server with no mail settings. */
  "valid": () => wb(),
};

/** An enhanced workbook (tables, seats, layout, sandbox replies). `duplicateSeat` plants one venue problem. */
export function enhancedWorkbook({ duplicateSeat = false } = {}) {
  const seats = [
    ["seat_id", "table_id", "seat_number", "planned_guest_id", "party_member_index"],
    ["T01-S01", "T01", 1, "G001", 0],
    ["T01-S02", "T01", 2, "G001", 1],
    ["T01-S03", "T01", 3, "G002", 0],
    ["T01-S04", "T01", duplicateSeat ? 3 : 4, "G003", 0],
    ["T01-S05", "T01", 5, "G003", 1],
    ["T01-S06", "T01", 6, null, null],
    ["T02-S01", "T02", 1, null, null],
    ["T02-S02", "T02", 2, null, null],
    ["T02-S03", "T02", 3, null, null],
    ["T02-S04", "T02", 4, null, null],
    ["T02-S05", "T02", 5, null, null],
    ["T02-S06", "T02", 6, null, null],
  ];
  return book({
    Guests: [[...GUEST_COLS, "preferred_table_id", "group_label"], ...GUESTS.map((g, i) => [...g, i < 2 ? "T01" : "T02", "Group"])],
    Event: [[...EVENT_COLS, "venue_name", "event_type", "event_start_local", "timezone"], [...EVENT.slice(0, 2), 12, ...EVENT.slice(3), "QA Hall", "Dinner", "10 Dec 2026, 7 PM", "Asia/Kolkata"]],
    Tables: [["table_id", "table_label", "shape", "capacity", "center_x_m", "center_y_m"], ["T01", "Orchid", "Round", 6, 3, 4], ["T02", "Jasmine", "Round", 6, 7, 4]],
    Seats: seats,
    Venue_Layout: [["element_id", "element_type", "label", "x_m", "y_m", "width_m", "depth_m"], ["V01", "Room", "QA Hall", 0, 0, 10, 8], ["V02", "Stage", "Stage", 3, 0.2, 4, 1], ["V03", "Entrance", "Entrance", 4, 7.6, 2, 0.4]],
    Demo_Replies: [["guest_id", "minutes_after_first_email", "reply_text"], ["G001", 5, "Yes, count me in."]],
  });
}
