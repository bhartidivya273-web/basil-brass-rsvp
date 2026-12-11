import { describe, it, expect } from "vitest";
import { buildAttention, buildTimeline, type ControlGuest, type ControlSnapshot } from "@/lib/controlRoom";

const g = (guest_id: string, o: Partial<ControlGuest> = {}): ControlGuest => ({
  guest_id,
  name: `Guest ${guest_id}`,
  vip: false,
  status: "INVITED",
  plus_ones: 0,
  seats: 0,
  dietary: { guest: [], plus_ones: [] },
  invited_at: "2026-12-01T09:31:00.000Z",
  reminders_sent: 0,
  clarifications_sent: 0,
  last_email_at: null,
  replied_at: null,
  opted_out: false,
  escalated: false,
  preferred_table_id: null,
  group_label: null,
  ...o,
});

const snap = (o: Partial<ControlSnapshot> = {}): ControlSnapshot => ({
  event: {
    event_id: "EV-01",
    name: "Dinner",
    status: "RUNNING",
    capacity: 4,
    t0: "2026-12-01T09:30:00.000Z",
    window_closes_at: "2026-12-01T10:15:00.000Z",
    final_sent: false,
    reminder_gap_minutes: 15,
    rsvp_window_minutes: 45,
    details: null,
  },
  guests: [g("G1"), g("G2", { vip: true })],
  messages: [],
  ...o,
});

const NOW_OPEN = new Date("2026-12-01T09:40:00Z");
const NOW_AFTER = new Date("2026-12-01T10:20:00Z");

describe("buildTimeline", () => {
  it("is empty with no event", () => {
    expect(buildTimeline({ event: null, guests: [], messages: [] }, NOW_OPEN)).toEqual([]);
  });

  it("lists only what really happened, in time order, and the window as upcoming while open", () => {
    const t = buildTimeline(
      snap({
        messages: [
          { id: 2, direction: "OUT", kind: "INVITATION", guest_id: "G2", subject: "s", at: "2026-12-01T09:31:00.000Z" },
          { id: 1, direction: "OUT", kind: "INVITATION", guest_id: "G1", subject: "s", at: "2026-12-01T09:30:30.000Z" },
          { id: 3, direction: "IN", kind: "REPLY", guest_id: "G1", subject: "s", at: "2026-12-01T09:35:00.000Z" },
        ],
      }),
      NOW_OPEN,
    );
    expect(t.map((e) => e.title)).toEqual(["Sending started", "Invitations sent", "First reply read", "RSVP window closes"]);
    expect(t.find((e) => e.title === "Invitations sent")?.detail).toBe("2 invitations");
    expect(t.map((e) => e.at)).toEqual([...t.map((e) => e.at)].sort());
  });

  it("adds close-out milestones only once their emails exist", () => {
    const t = buildTimeline(
      snap({
        event: { ...snap().event!, status: "CLOSED", final_sent: true },
        messages: [
          { id: 4, direction: "OUT", kind: "ESCALATION", guest_id: "G2", subject: "s", at: "2026-12-01T10:15:30.000Z" },
          { id: 5, direction: "OUT", kind: "FINAL_HEADCOUNT", guest_id: null, subject: "s", at: "2026-12-01T10:16:00.000Z" },
        ],
      }),
      NOW_AFTER,
    );
    const titles = t.map((e) => e.title);
    expect(titles).toContain("RSVP window closed");
    expect(titles).toContain("VIP escalations sent to the host");
    expect(titles.at(-1)).toBe("Final headcount sent to the host");
    expect(titles).not.toContain("Seats given out");
  });
});

describe("buildAttention", () => {
  it("flags a waiting VIP only while the window is open", () => {
    expect(buildAttention(snap(), NOW_OPEN).map((a) => a.key)).toContain("vip");
    expect(buildAttention(snap(), NOW_AFTER).map((a) => a.key)).not.toContain("vip");
  });

  it("flags a silent VIP after close, bounces, clarifying guests and capacity pressure", () => {
    const a = buildAttention(
      snap({
        guests: [g("G1", { status: "CLARIFYING" }), g("G2", { vip: true, status: "NO_REPLY" }), g("G3", { status: "ACCEPTED", plus_ones: 4 })],
        messages: [{ id: 9, direction: "IN", kind: "BOUNCE", guest_id: "G1", subject: null, at: "2026-12-01T09:50:00.000Z" }],
      }),
      NOW_OPEN,
    ).map((x) => x.key);
    expect(a).toEqual(expect.arrayContaining(["clarifying", "silent-vip", "bounce", "capacity"]));
  });

  it("is quiet when nothing needs attention", () => {
    expect(buildAttention(snap({ guests: [g("G1", { status: "ACCEPTED" })] }), NOW_OPEN)).toEqual([]);
  });
});

describe("maskEmails", () => {
  it("hides every email address and leaves the rest of the text alone", async () => {
    const { maskEmails } = await import("@/lib/controlRoom");
    expect(maskEmails("VIP Aarav (a.mehta+u01@gmail.com) and host@example.co.in never replied.")).toBe(
      "VIP Aarav ([email hidden]) and [email hidden] never replied.",
    );
    expect(maskEmails("Yes, 2 of us. She is vegan.")).toBe("Yes, 2 of us. She is vegan.");
  });
});
