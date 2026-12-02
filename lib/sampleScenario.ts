import type { SandboxConfig } from "./sandbox";
import type { Venue } from "./venue";

/**
 * The built-in sample event: the same scenario as fixtures/enhanced-sample.xlsx (Orchid Hall,
 * two tables of six, ten guests). All names and addresses are made up. Used by "Explore a sample
 * event"; it is never mixed with live data.
 */
const venue: Venue = {
  name: "Orchid Hall",
  room: { width_m: 10, depth_m: 8 },
  tables: [
    { table_id: "T01", table_label: "Orchid", shape: "round", capacity: 6, center_x_m: 3, center_y_m: 4, width_m: 1.8, depth_m: 1.8, rotation_deg: 0 },
    { table_id: "T02", table_label: "Jasmine", shape: "round", capacity: 6, center_x_m: 7, center_y_m: 4, width_m: 1.8, depth_m: 1.8, rotation_deg: 0 },
  ],
  seats: [
    { seat_id: "T01-S01", table_id: "T01", seat_number: 1, planned_guest_id: "G001", party_member_index: 0 },
    { seat_id: "T01-S02", table_id: "T01", seat_number: 2, planned_guest_id: "G001", party_member_index: 1 },
    { seat_id: "T01-S03", table_id: "T01", seat_number: 3, planned_guest_id: "G002", party_member_index: 0 },
    { seat_id: "T01-S04", table_id: "T01", seat_number: 4, planned_guest_id: "G003", party_member_index: 0 },
    { seat_id: "T01-S05", table_id: "T01", seat_number: 5, planned_guest_id: "G003", party_member_index: 1 },
    { seat_id: "T01-S06", table_id: "T01", seat_number: 6, planned_guest_id: "G004", party_member_index: 0 },
    { seat_id: "T02-S01", table_id: "T02", seat_number: 1, planned_guest_id: "G007", party_member_index: 0 },
    { seat_id: "T02-S02", table_id: "T02", seat_number: 2, planned_guest_id: "G007", party_member_index: 1 },
    { seat_id: "T02-S03", table_id: "T02", seat_number: 3, planned_guest_id: "G008", party_member_index: 0 },
    { seat_id: "T02-S04", table_id: "T02", seat_number: 4, planned_guest_id: "G008", party_member_index: 1 },
    { seat_id: "T02-S05", table_id: "T02", seat_number: 5, planned_guest_id: "G008", party_member_index: 2 },
    { seat_id: "T02-S06", table_id: "T02", seat_number: 6, planned_guest_id: "G008", party_member_index: 3 },
  ],
  elements: [
    { element_id: "V01", element_type: "room", label: "Orchid Hall", x_m: 0, y_m: 0, width_m: 10, depth_m: 8 },
    { element_id: "V02", element_type: "stage", label: "Stage", x_m: 3, y_m: 0.2, width_m: 4, depth_m: 1 },
    { element_id: "V03", element_type: "entrance", label: "Entrance", x_m: 4, y_m: 7.6, width_m: 2, depth_m: 0.4 },
    { element_id: "V04", element_type: "buffet", label: "Buffet", x_m: 0.2, y_m: 2, width_m: 0.7, depth_m: 4 },
  ],
};

export const SAMPLE_CONFIG: SandboxConfig = {
  event: {
    event_id: "EV-10",
    event_name: "Sample Client Dinner",
    venue_capacity: 12,
    reminder_gap_minutes: 15,
    rsvp_window_minutes: 45,
    venue_name: "Orchid Hall",
    event_type: "Client dinner",
    event_start_local: "10 Dec 2026, 7 PM",
    timezone: "Asia/Kolkata",
  },
  guests: [
    { guest_id: "G001", name: "Neha Joshi", vip: true, preferred_table_id: "T01", group_label: "Client team" },
    { guest_id: "G002", name: "Arjun Mehta", vip: false, preferred_table_id: "T01", group_label: "Client team" },
    { guest_id: "G003", name: "Priya Rao", vip: false, preferred_table_id: "T01", group_label: "Client team" },
    { guest_id: "G004", name: "Vikram Shah", vip: true, preferred_table_id: "T01", group_label: "Client team" },
    { guest_id: "G005", name: "Sara Khan", vip: false, preferred_table_id: "T02", group_label: "Partners" },
    { guest_id: "G006", name: "Rohan Desai", vip: false, preferred_table_id: "T02", group_label: "Partners" },
    { guest_id: "G007", name: "Ananya Iyer", vip: true, preferred_table_id: "T02", group_label: "Partners" },
    { guest_id: "G008", name: "Karan Malhotra", vip: false, preferred_table_id: "T02", group_label: "Partners" },
    { guest_id: "G009", name: "Meera Nair", vip: false, preferred_table_id: "T01", group_label: "Partners" },
    { guest_id: "G010", name: "Imran Sheikh", vip: false, preferred_table_id: "T02", group_label: "Partners" },
  ],
  replies: [
    { guest_id: "G001", minutes_after_first_email: 5, reply_text: "Yes, I'll attend with my wife. I am vegetarian and she is vegan." },
    { guest_id: "G002", minutes_after_first_email: 8, reply_text: "Count me in, thanks!" },
    { guest_id: "G008", minutes_after_first_email: 9, reply_text: "Yes! We'll be four of us. One of us has a peanut allergy." },
    { guest_id: "G005", minutes_after_first_email: 10, reply_text: "Sorry, won't be able to make it." },
    { guest_id: "G003", minutes_after_first_email: 12, reply_text: "Coming with my husband. He's Jain." },
    { guest_id: "G006", minutes_after_first_email: 14, reply_text: "Maybe, I'll see." },
    { guest_id: "G009", minutes_after_first_email: 15, reply_text: "Please don't email me again." },
    { guest_id: "G007", minutes_after_first_email: 20, reply_text: "Yes, with my sister and my mother. Two of us are vegetarian." },
    { guest_id: "G010", minutes_after_first_email: 25, reply_text: "Yes, bringing my wife." },
    { guest_id: "G006", minutes_after_first_email: 30, reply_text: "Still not sure, sorry." },
    { guest_id: "G005", minutes_after_first_email: 50, reply_text: "Actually I can come after all!" },
  ],
  venue,
};
