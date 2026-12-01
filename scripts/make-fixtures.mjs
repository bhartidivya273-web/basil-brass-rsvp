// Writes test workbooks to fixtures/: one good file, one with a warning, and one bad file
// per validation rule in BUILD_SPEC section 5. Run: node scripts/make-fixtures.mjs
import * as XLSX from "xlsx";
import { mkdirSync, writeFileSync } from "node:fs";

const OUT = "fixtures";
const G = ["guest_id", "name", "email", "vip"];
const E = ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"];

const guests = [
  ["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"],
  ["G002", "Arjun Mehta", "arjun.mehta@example.com", "No"],
  ["G003", "Priya Rao", "priya.rao@example.com", "No"],
  ["G004", "Vikram Shah", "vikram.shah@example.com", "Yes"],
  ["G005", "Sara Khan", "sara.khan@example.com", "No"],
];
const event = ["EV-01", "Annual Client Dinner", 60, "host@example.com", 15, 45];
const ev = (col, value) => {
  const row = [...event];
  row[E.indexOf(col)] = value;
  return [E, row];
};

function book(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    if (rows) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return Buffer.from(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}
const wb = ({ g = [G, ...guests], e = [E, event] } = {}) => book({ Guests: g, Event: e });

const files = {
  "good-5-guests.xlsx": wb(),
  "warn-long-window.xlsx": wb({ e: ev("rsvp_window_minutes", 180) }),
  "bad-not-xlsx.xlsx": Buffer.from("guest_id,name,email,vip\nG001,Neha,neha@example.com,Yes\n"),
  "bad-empty-file.xlsx": Buffer.alloc(0),
  "bad-missing-guests-sheet.xlsx": book({ Event: [E, event] }),
  "bad-missing-event-sheet.xlsx": book({ Guests: [G, ...guests] }),
  "bad-missing-column.xlsx": wb({ e: [E.filter((c) => c !== "host_email"), ["EV-01", "Dinner", 60, 15, 45]] }),
  "bad-empty-guest-list.xlsx": wb({ g: [G] }),
  "bad-guest-email.xlsx": wb({
    g: [G, ["G001", "Neha Joshi", "", "Yes"], ["G002", "Arjun Mehta", "arjun@", "No"]],
  }),
  "bad-no-host-email.xlsx": wb({ e: ev("host_email", "") }),
  "bad-capacity.xlsx": wb({ e: ev("venue_capacity", "sixty") }),
  "bad-timers.xlsx": wb({ e: [E, ["EV-01", "Annual Client Dinner", 60, "host@example.com", "", "two hours"]] }),
  "bad-duplicates.xlsx": wb({
    g: [G, ...guests, ["G001", "Neha Again", "other@example.com", "No"], ["G006", "Copy", "ARJUN.MEHTA@example.com", "No"]],
  }),
  "bad-missing-id-or-name.xlsx": wb({ g: [G, ...guests, ["", "No Id", "noid@example.com", "No"], ["G007", "", "noname@example.com", "No"]] }),
  "bad-event-two-rows.xlsx": wb({ e: [E, event, ["EV-02", "Second Event", 30, "host@example.com", 10, 30]] }),
  "bad-vip-value.xlsx": wb({ g: [G, ["G001", "Neha Joshi", "neha.joshi@example.com", "maybe"]] }),
};

mkdirSync(OUT, { recursive: true });
for (const [name, buf] of Object.entries(files)) {
  writeFileSync(`${OUT}/${name}`, buf);
  console.log(`${OUT}/${name}`);
}
