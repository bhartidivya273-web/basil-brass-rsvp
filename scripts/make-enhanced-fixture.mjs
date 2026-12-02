// Writes fixtures/enhanced-sample.xlsx: the original Guests + Event sheets plus the optional
// enhanced sheets (Tables, Seats, Venue_Layout, Demo_Replies, Readme). All addresses are example.com.
// Run: node scripts/make-enhanced-fixture.mjs
import * as XLSX from "xlsx";
import { mkdirSync, writeFileSync } from "node:fs";

const OUT = "fixtures";

const guests = [
  ["guest_id", "name", "email", "vip", "preferred_table_id", "group_label"],
  ["G001", "Neha Joshi", "neha.joshi@example.com", "Yes", "T01", "Client team"],
  ["G002", "Arjun Mehta", "arjun.mehta@example.com", "No", "T01", "Client team"],
  ["G003", "Priya Rao", "priya.rao@example.com", "No", "T01", "Client team"],
  ["G004", "Vikram Shah", "vikram.shah@example.com", "Yes", "T01", "Client team"],
  ["G005", "Sara Khan", "sara.khan@example.com", "No", "T02", "Partners"],
  ["G006", "Rohan Desai", "rohan.desai@example.com", "No", "T02", "Partners"],
  ["G007", "Ananya Iyer", "ananya.iyer@example.com", "Yes", "T02", "Partners"],
  ["G008", "Karan Malhotra", "karan.malhotra@example.com", "No", "T02", "Partners"],
  ["G009", "Meera Nair", "meera.nair@example.com", "No", "T01", "Partners"],
  ["G010", "Imran Sheikh", "imran.sheikh@example.com", "No", "T02", "Partners"],
];

const event = [
  [
    "event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes",
    "venue_name", "event_type", "event_start_local", "timezone",
  ],
  [
    "EV-10", "Sample Client Dinner", 12, "host@example.com", 15, 45,
    "Orchid Hall", "Client dinner", "10 Dec 2026, 7 PM", "Asia/Kolkata",
  ],
];

// Blank width_m, depth_m and rotation_deg: the parser derives sensible defaults.
const tables = [
  ["table_id", "table_label", "shape", "capacity", "center_x_m", "center_y_m", "width_m", "depth_m", "rotation_deg"],
  ["T01", "Orchid", "Round", 6, 3, 4, null, null, null],
  ["T02", "Jasmine", "Round", 6, 7, 4, null, null, null],
];

const seats = [
  ["seat_id", "table_id", "seat_number", "planned_guest_id", "party_member_index"],
  ["T01-S01", "T01", 1, "G001", 0],
  ["T01-S02", "T01", 2, "G001", 1],
  ["T01-S03", "T01", 3, "G002", 0],
  ["T01-S04", "T01", 4, "G003", 0],
  ["T01-S05", "T01", 5, "G003", 1],
  ["T01-S06", "T01", 6, "G004", 0],
  ["T02-S01", "T02", 1, "G007", 0],
  ["T02-S02", "T02", 2, "G007", 1],
  ["T02-S03", "T02", 3, "G008", 0],
  ["T02-S04", "T02", 4, "G008", 1],
  ["T02-S05", "T02", 5, "G008", 2],
  ["T02-S06", "T02", 6, "G008", 3],
];

const layout = [
  ["element_id", "element_type", "label", "x_m", "y_m", "width_m", "depth_m"],
  ["V01", "Room", "Orchid Hall", 0, 0, 10, 8],
  ["V02", "Stage", "Stage", 3, 0.2, 4, 1],
  ["V03", "Entrance", "Entrance", 4, 7.6, 2, 0.4],
  ["V04", "Buffet", "Buffet", 0.2, 2, 0.7, 4],
];

const demoReplies = [
  ["guest_id", "minutes_after_first_email", "reply_text"],
  ["G001", 5, "Yes, I'll attend with my wife. I am vegetarian and she is vegan."],
  ["G002", 8, "Count me in, thanks!"],
  ["G008", 9, "Yes! We'll be four of us. One of us has a peanut allergy."],
  ["G005", 10, "Sorry, won't be able to make it."],
  ["G003", 12, "Coming with my husband. He's Jain."],
  ["G006", 14, "Maybe, I'll see."],
  ["G009", 15, "Please don't email me again."],
  ["G007", 20, "Yes, with my sister and my mother. Two of us are vegetarian."],
  ["G010", 25, "Yes, bringing my wife."],
  ["G006", 30, "Still not sure, sorry."],
  ["G005", 50, "Actually I can come after all!"],
];

const readme = [
  ["Basil & Brass enhanced sample workbook"],
  ["Guests and Event are the original two sheets. They are all the live flow needs."],
  ["Tables, Seats and Venue_Layout are optional: they describe the room for the seating view."],
  ["Demo_Replies is optional and only used in sandbox mode. It is never sent anywhere."],
  ["Distances are in metres, measured from the top-left corner of the room."],
  ["A table's centre is its middle; a layout element's x_m and y_m are its top-left corner."],
  ["event_start_local is when the event happens. It is separate from the RSVP window."],
  ["Planned seats are preferences, not reservations. This sheet is ignored by the app."],
];

const sheets = {
  Guests: guests,
  Event: event,
  Tables: tables,
  Seats: seats,
  Venue_Layout: layout,
  Demo_Replies: demoReplies,
  Readme: readme,
};
const wb = XLSX.utils.book_new();
for (const [name, rows] of Object.entries(sheets)) {
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
}
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/enhanced-sample.xlsx`, Buffer.from(XLSX.write(wb, { type: "array", bookType: "xlsx" })));
console.log(`${OUT}/enhanced-sample.xlsx`);
