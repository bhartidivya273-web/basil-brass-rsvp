import { describe, it, expect } from "vitest";
import { formatIst, invitationEmail, uploadProblemEmail } from "@/lib/templates";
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
