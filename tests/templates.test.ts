import { describe, it, expect } from "vitest";
import {
  confirmationEmail,
  escalationEmail,
  formatIst,
  invitationEmail,
  reminderEmail,
  uploadProblemEmail,
  waitlistEmail,
} from "@/lib/templates";
import type { EventInfo, GuestRow } from "@/lib/parseWorkbook";

const event: EventInfo = {
  event_id: "EV-01",
  event_name: "Annual Client Dinner",
  venue_capacity: 60,
  host_email: "host@example.com",
  reminder_gap_minutes: 15,
  rsvp_window_minutes: 45,
};
const guest: GuestRow = { guest_id: "G001", name: "Neha Joshi", email: "neha@example.com", vip: true, position: 0 };
// 2026-12-01 10:15 UTC = 3:45 pm IST
const replyBy = new Date("2026-12-01T10:15:00Z");

const FORBIDDEN = /caterer|vip|other guests|waitlist/i;

describe("formatIst", () => {
  it("formats a time in India Standard Time", () => {
    expect(formatIst(replyBy)).toBe("3:45 pm IST on Tue 1 Dec 2026");
  });
});

describe("invitationEmail", () => {
  const m = invitationEmail(event, guest, replyBy);

  it("has the exact subject", () => {
    expect(m.subject).toBe("[EV-01] You're invited: Annual Client Dinner. Will you join us?");
  });

  it("addresses the guest by first name and names the event", () => {
    expect(m.text).toMatch(/^Dear Neha,/);
    expect(m.text).toContain("Annual Client Dinner");
  });

  it("asks the three questions as a numbered list and invites a free-text reply", () => {
    expect(m.text).toContain("1. Are you coming?");
    expect(m.text).toContain("2. Are you bringing anyone? If so, how many people?");
    expect(m.text).toContain("3. Do you or anyone you bring have any dietary requirements?");
    expect(m.text).toMatch(/reply to this email in your own words/i);
  });

  it("states the reply-by time and has no links or internal wording", () => {
    expect(m.text).toContain("Please reply by 3:45 pm IST on Tue 1 Dec 2026.");
    expect(m.text).not.toMatch(/https?:\/\//);
    expect(m.text).not.toMatch(FORBIDDEN);
  });

  it("keeps unusual event names intact in the subject", () => {
    const odd = invitationEmail({ ...event, event_name: `Diwali "Gala" & Awards` }, guest, replyBy);
    expect(odd.subject).toBe(`[EV-01] You're invited: Diwali "Gala" & Awards. Will you join us?`);
  });
});

describe("close-time and reminder emails", () => {
  const ev = { event_id: "EV-01", event_name: "Annual Client Dinner" };

  it("reminder: exact subject, the three questions again, and the reply-by time", () => {
    const m = reminderEmail(ev, guest, replyBy);
    expect(m.subject).toBe("[EV-01] Reminder: are you joining us at Annual Client Dinner?");
    expect(m.text).toMatch(/^Dear Neha,/);
    expect(m.text).toContain("1. Are you coming?");
    expect(m.text).toContain("3. Do you or anyone you bring have any dietary requirements?");
    expect(m.text).toContain("Please reply by 3:45 pm IST on Tue 1 Dec 2026.");
    expect(m.text).not.toMatch(FORBIDDEN);
  });

  it("confirmation: exact subject, seats and the diets we recorded for each seat", () => {
    const m = confirmationEmail(ev, guest, 3, { guest: ["vegetarian"], plus_ones: [["vegan", "nut-allergy"]] });
    expect(m.subject).toBe("[EV-01] You're confirmed for Annual Client Dinner");
    expect(m.text).toContain("Seats reserved: 3 (you and 2 guests).");
    expect(m.text).toContain("- You: vegetarian\n- Guest 1: vegan, nut-allergy\n- Guest 2: none");
    expect(m.text).not.toMatch(FORBIDDEN);
    expect(confirmationEmail(ev, guest, 1, { guest: [], plus_ones: [] }).text).toContain(
      "Seats reserved: 1 (just you).\nDietary requirements we recorded:\n- You: none",
    );
  });

  it("waitlist: exact subject, says 'waitlist' plainly, no seat, no promise", () => {
    const m = waitlistEmail(ev, guest);
    expect(m.subject).toBe("[EV-01] You're on the waitlist for Annual Client Dinner");
    expect(m.text).toContain("You are on the waitlist for Annual Client Dinner. We do not currently have a seat for you.");
    expect(m.text).toContain("only if a seat becomes available and the host decides");
    expect(m.text).not.toMatch(/move you up|guarantee|will have a seat|caterer|vip/i);
  });

  it("escalation: exact subject, who the VIP is, never replied, not counted, host's call", () => {
    const m = escalationEmail(ev, { guest_id: "G004", name: "Vikram Shah", email: "vikram@example.com" }, replyBy);
    expect(m.subject).toBe("[EV-01] ESCALATION [G004]");
    expect(m.text).toContain("Guest ID: G004\nName: Vikram Shah\nEmail: vikram@example.com");
    expect(m.text).toMatch(/never replied/);
    expect(m.text).toContain("They are not counted in the final headcount (G004 | NO_REPLY | 0).");
    expect(m.text).toMatch(/your call whether to hold a seat/);
    expect(m.text).not.toMatch(/caterer/i);
  });
});

describe("uploadProblemEmail", () => {
  it("uses the event ID when it is readable and lists every problem", () => {
    const m = uploadProblemEmail("EV-01", ["The guest list has no guests.", "Venue capacity must be a positive whole number."]);
    expect(m.subject).toBe("[EV-01] Upload problem: no emails were sent to guests");
    expect(m.text).toContain("- The guest list has no guests.\n- Venue capacity must be a positive whole number.");
    expect(m.text).toMatch(/no emails were sent to guests/i);
    expect(m.text).not.toMatch(FORBIDDEN);
  });

  it("falls back to [EVENT] when no event ID could be read", () => {
    expect(uploadProblemEmail(null, ["x"]).subject).toBe("[EVENT] Upload problem: no emails were sent to guests");
  });
});
