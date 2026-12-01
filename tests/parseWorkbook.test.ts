import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseWorkbook } from "@/lib/parseWorkbook";
import {
  EVENT_HEADERS,
  GOOD_EVENT,
  GOOD_GUESTS,
  GUEST_HEADERS,
  eventWith,
  goodWorkbook,
  makeWorkbook,
} from "./helpers/makeWorkbook";

const NOT_XLSX = "This file isn't a readable .xlsx. Upload the Basil & Brass template.";

describe("parseWorkbook: valid files", () => {
  it("reads the real template exactly", () => {
    const r = parseWorkbook(readFileSync("public/template.xlsx"));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.event).toEqual({
      event_id: "EV-01",
      event_name: "Annual Client Dinner",
      venue_capacity: 60,
      host_email: "host@example.com",
      reminder_gap_minutes: 15,
      rsvp_window_minutes: 45,
    });
    expect(r.guests).toEqual([
      { guest_id: "G001", name: "Neha Joshi", email: "neha.joshi@example.com", vip: true, position: 0 },
    ]);
    expect(r.warnings).toEqual([]);
  });

  it("keeps guests in file order with positions and VIP flags", () => {
    const r = parseWorkbook(goodWorkbook());
    expect(r.ok).toBe(true);
    expect(r.guests.map((g) => [g.guest_id, g.vip, g.position])).toEqual([
      ["G001", true, 0],
      ["G002", false, 1],
      ["G003", false, 2],
    ]);
    expect(r.reportTo).toEqual({ event_id: "EV-01", host_email: "host@example.com" });
  });

  it("is lenient on header case, spaces, column order, extra columns and blank rows", () => {
    const guests = [
      ["  VIP ", "Notes", "Email", "Guest ID", "NAME"],
      ["y", "front row", " A@Example.com ", "G001", " Asha "],
      [null, null, null, null, null],
      ["", "", "b@example.com", "G002", "Bo"],
    ];
    const event = [
      ["Event_ID", "event name", "Venue-Capacity", "HOST_EMAIL", "Reminder Gap Minutes", "rsvp_window_minutes", "extra"],
      ["EV-07", "Offsite", "1,000", "host@example.com", "2", 5, "x"],
    ];
    const r = parseWorkbook(makeWorkbook({ guests, event }));
    expect(r.errors).toEqual([]);
    expect(r.event?.venue_capacity).toBe(1000);
    expect(r.event?.reminder_gap_minutes).toBe(2);
    expect(r.guests).toEqual([
      { guest_id: "G001", name: "Asha", email: "A@Example.com", vip: true, position: 0 },
      { guest_id: "G002", name: "Bo", email: "b@example.com", vip: false, position: 1 },
    ]);
  });

  it("finds sheets case-insensitively and ignores extra sheets", () => {
    const buf = makeWorkbook({
      " guests ": [GUEST_HEADERS, ...GOOD_GUESTS],
      EVENT: [EVENT_HEADERS, GOOD_EVENT],
      Notes: [["anything"]],
    });
    expect(parseWorkbook(buf).ok).toBe(true);
  });

  it("accepts the spec's earlier column names as aliases", () => {
    const guests = [["guest_id", "name", "email", "is_vip"], ["G001", "A", "a@example.com", "TRUE"]];
    const event = [
      ["event_id", "event_name", "venue_capacity", "host_email", "reminder_after_min", "window_close_min"],
      ["EV-01", "Dinner", 10, "host@example.com", 1, 3],
    ];
    const r = parseWorkbook(makeWorkbook({ Guests: guests, Event: event }));
    expect(r.errors).toEqual([]);
    expect(r.guests[0].vip).toBe(true);
    expect(r.event?.rsvp_window_minutes).toBe(3);
  });

  it("accepts numeric guest IDs and boolean VIP cells", () => {
    const guests = [GUEST_HEADERS, [1, "A", "a@example.com", true], [2, "B", "b@example.com", false]];
    const r = parseWorkbook(goodWorkbook({ guests }));
    expect(r.errors).toEqual([]);
    expect(r.guests.map((g) => [g.guest_id, g.vip])).toEqual([
      ["1", true],
      ["2", false],
    ]);
  });

  it("treats a blank VIP cell as not a VIP, and accepts every yes/no spelling", () => {
    const vals = ["", "yes", "YES", "y", "true", "1", 1, "no", "N", "false", "0", 0];
    const guests = [GUEST_HEADERS, ...vals.map((v, i) => [`G${i}`, "X", `x${i}@example.com`, v])];
    const r = parseWorkbook(goodWorkbook({ guests }));
    expect(r.errors).toEqual([]);
    expect(r.guests.map((g) => g.vip)).toEqual([
      false, true, true, true, true, true, true, false, false, false, false, false,
    ]);
  });

  it("warns, but accepts, a window longer than 120 minutes", () => {
    const r = parseWorkbook(goodWorkbook({ event: eventWith("rsvp_window_minutes", 180) }));
    expect(r.ok).toBe(true);
    expect(r.warnings).toContain("This window is longer than the 2-hour target.");
  });

  it("warns when the reminder gap is not shorter than the window", () => {
    const event = [EVENT_HEADERS, ["EV-01", "Dinner", 60, "host@example.com", 45, 45]];
    const r = parseWorkbook(goodWorkbook({ event }));
    expect(r.ok).toBe(true);
    expect(r.warnings).toContain(
      "The reminder gap is not shorter than the RSVP window, so no reminders will be sent.",
    );
  });
});

describe("parseWorkbook: unreadable files", () => {
  it.each([
    ["empty buffer", new Uint8Array(0)],
    ["plain text", new TextEncoder().encode("guest_id,name\nG001,A")],
    ["random bytes starting with PK", new Uint8Array([0x50, 0x4b, 1, 2, 3, 4, 5])],
    ["legacy .xls (CFB) header", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])],
  ])("%s", (_label, buf) => {
    const r = parseWorkbook(buf);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([NOT_XLSX]);
    expect(r.reportTo).toEqual({ event_id: null, host_email: null });
  });
});

describe("parseWorkbook: validation errors (spec section 5)", () => {
  const errorsFor = (buf: Uint8Array) => {
    const r = parseWorkbook(buf);
    expect(r.ok).toBe(false);
    expect(r.event).toBeNull();
    expect(r.guests).toEqual([]);
    return r.errors;
  };

  it("missing Guests sheet", () => {
    expect(errorsFor(goodWorkbook({ guests: null }))).toEqual(["Sheet 'Guests' is missing."]);
  });

  it("missing Event sheet", () => {
    expect(errorsFor(goodWorkbook({ event: null }))).toEqual(["Sheet 'Event' is missing."]);
  });

  it("required column missing", () => {
    const event = [EVENT_HEADERS.filter((h) => h !== "host_email"), ["EV-01", "D", 60, 15, 45]];
    expect(errorsFor(goodWorkbook({ event }))).toEqual(["Sheet 'Event' has no 'host_email' column."]);
    const guests = [["guest_id", "name", "vip"], ["G001", "A", "No"]];
    expect(errorsFor(goodWorkbook({ guests }))).toEqual(["Sheet 'Guests' has no 'email' column."]);
  });

  it("empty guest list (headers only, or a blank sheet)", () => {
    expect(errorsFor(goodWorkbook({ guests: [GUEST_HEADERS] }))).toEqual(["The guest list has no guests."]);
    expect(errorsFor(goodWorkbook({ guests: [] }))).toEqual(["The guest list has no guests."]);
  });

  it("guest with no email, and guest with a malformed email", () => {
    const guests = [GUEST_HEADERS, ["G001", "Neha Joshi", "", "No"], ["G002", "Arjun Mehta", "arjun@", "No"]];
    expect(errorsFor(goodWorkbook({ guests }))).toEqual([
      "Guest G001 (Neha Joshi) has no email.",
      "Guest G002 (Arjun Mehta) has an invalid email: 'arjun@'.",
    ]);
  });

  it("event with no host email: nobody to report to", () => {
    const r = parseWorkbook(goodWorkbook({ event: eventWith("host_email", "") }));
    expect(r.errors).toEqual(["The event has no host email, so there is no one to report to."]);
    expect(r.reportTo).toEqual({ event_id: "EV-01", host_email: null });
  });

  it("malformed host email", () => {
    const r = parseWorkbook(goodWorkbook({ event: eventWith("host_email", "host at example") }));
    expect(r.errors).toEqual(["The host email 'host at example' is not a valid email address."]);
    expect(r.reportTo.host_email).toBeNull();
  });

  it.each([[""], ["sixty"], [0], [-5], [12.5], ["60 seats"]])("capacity %j", (v) => {
    expect(errorsFor(goodWorkbook({ event: eventWith("venue_capacity", v) }))).toEqual([
      "Venue capacity must be a positive whole number.",
    ]);
  });

  it.each([[""], ["soon"], [0], [-1]])("reminder gap %j", (v) => {
    expect(errorsFor(goodWorkbook({ event: eventWith("reminder_gap_minutes", v) }))).toEqual([
      "Reminder gap must be a positive number of minutes.",
    ]);
  });

  it.each([[""], ["two hours"], [0], [-30]])("window %j", (v) => {
    expect(errorsFor(goodWorkbook({ event: eventWith("rsvp_window_minutes", v) }))).toEqual([
      "RSVP window must be a positive number of minutes.",
    ]);
  });

  it("duplicate guest ID and duplicate email (any case)", () => {
    const guests = [
      GUEST_HEADERS,
      ["G001", "A", "a@example.com", "No"],
      ["G001", "B", "b@example.com", "No"],
      ["G003", "C", "A@EXAMPLE.com", "No"],
    ];
    expect(errorsFor(goodWorkbook({ guests }))).toEqual([
      "G001 appears twice.",
      "Email A@EXAMPLE.com appears twice (G001 and G003).",
    ]);
  });

  it("missing guest ID or name", () => {
    const guests = [
      GUEST_HEADERS,
      ["G001", "A", "a@example.com", "No"],
      ["G002", "B", "b@example.com", "No"],
      ["G003", "C", "c@example.com", "No"],
      ["", "Dev", "d@example.com", "No"],
      ["G005", "", "e@example.com", "No"],
    ];
    expect(errorsFor(goodWorkbook({ guests }))).toEqual([
      "Row 5 has no guest ID.",
      "Guest G005 (row 6) has no name.",
    ]);
  });

  it("invalid VIP value", () => {
    const guests = [GUEST_HEADERS, ["G001", "Neha Joshi", "n@example.com", "maybe"]];
    expect(errorsFor(goodWorkbook({ guests }))).toEqual([
      "Guest G001 (Neha Joshi) has VIP value 'maybe'. Use Yes or No.",
    ]);
  });

  it("event sheet with zero rows, or more than one row", () => {
    expect(errorsFor(goodWorkbook({ event: [EVENT_HEADERS] }))).toEqual(["Event sheet must have exactly one row."]);
    expect(errorsFor(goodWorkbook({ event: [] }))).toEqual(["Event sheet must have exactly one row."]);
    const two = [EVENT_HEADERS, GOOD_EVENT, ["EV-02", "Other", 10, "h@example.com", 5, 10]];
    expect(errorsFor(goodWorkbook({ event: two }))).toEqual(["Event sheet must have exactly one row."]);
  });

  it("event with no ID or no name", () => {
    expect(errorsFor(goodWorkbook({ event: eventWith("event_id", "") }))).toEqual(["The event has no event ID."]);
    expect(errorsFor(goodWorkbook({ event: eventWith("event_name", " ") }))).toEqual([
      "The event has no event name.",
    ]);
  });

  it("collects every problem in the file at once, and still reports who to tell", () => {
    const guests = [GUEST_HEADERS, ["G001", "A", "", "No"], ["G001", "B", "b@example.com", "No"]];
    const event = [EVENT_HEADERS, ["EV-09", "Dinner", "lots", "host@example.com", 15, 45]];
    const r = parseWorkbook(makeWorkbook({ Guests: guests, Event: event }));
    expect(r.errors).toEqual([
      "Guest G001 (A) has no email.",
      "G001 appears twice.",
      "Venue capacity must be a positive whole number.",
    ]);
    expect(r.reportTo).toEqual({ event_id: "EV-09", host_email: "host@example.com" });
  });
});
