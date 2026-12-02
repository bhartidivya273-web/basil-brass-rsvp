import { describe, it, expect } from "vitest";
import { allocate, seatingOrder, type Party } from "@/lib/allocate";
import { computeClose, reminderDue, type CloseGuest } from "@/lib/close";
import { buildFinalHeadcount, countDietary, parseStoredDietary, type HeadcountGuest } from "@/lib/headcount";

const t = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, min));
const party = (pk: number, o: Partial<Party> = {}): Party => ({
  pk,
  vip: false,
  plus_ones: 0,
  replied_at: t(pk),
  position: pk,
  ...o,
});

describe("seatingOrder", () => {
  it("puts VIP parties first, then orders by reply time, then file order", () => {
    const t = (m: number) => new Date(Date.UTC(2026, 11, 1, 9, m));
    const order = seatingOrder([
      { pk: 1, vip: false, replied_at: t(5), position: 0 },
      { pk: 2, vip: true, replied_at: t(40), position: 1 },
      { pk: 3, vip: false, replied_at: t(5), position: 2 },
      { pk: 4, vip: false, replied_at: t(1), position: 3 },
    ]);
    expect(order.map((p) => p.pk)).toEqual([2, 4, 1, 3]);
  });
});

describe("allocate (spec section 7)", () => {
  it("seats VIP parties first (by reply time), then others by reply time", () => {
    const a = allocate(
      [
        party(1, { replied_at: t(1) }),
        party(2, { vip: true, replied_at: t(9) }),
        party(3, { replied_at: t(2) }),
        party(4, { vip: true, replied_at: t(5) }),
      ],
      3,
    );
    expect(a.attending.map((x) => x.pk)).toEqual([4, 2, 1]);
    expect(a.waitlisted.map((x) => x.pk)).toEqual([3]);
    expect(a.total).toBe(3);
  });

  it("waitlists a whole party that doesn't fit, then keeps going so a smaller later party can sit", () => {
    const a = allocate(
      [party(1, { plus_ones: 1 }), party(2, { plus_ones: 3 }), party(3, { plus_ones: 0 }), party(4, { plus_ones: 1 })],
      4,
    );
    // 1 takes 2 seats; 2 needs 4 (only 2 left) → waitlisted whole; 3 takes 1; 4 needs 2 (1 left) → waitlisted
    expect(a.attending).toEqual([
      { pk: 1, seats: 2 },
      { pk: 3, seats: 1 },
    ]);
    expect(a.waitlisted.map((x) => x.pk)).toEqual([2, 4]);
    expect(a.total).toBe(3);
  });

  it("a VIP's plus-ones travel with the VIP as one unit", () => {
    const a = allocate([party(1), party(2, { vip: true, plus_ones: 2, replied_at: t(30) })], 3);
    expect(a.attending).toEqual([{ pk: 2, seats: 3 }]);
    expect(a.waitlisted.map((x) => x.pk)).toEqual([1]);
  });

  it("breaks reply-time ties by file order", () => {
    const a = allocate([party(5, { replied_at: t(1), position: 1 }), party(6, { replied_at: t(1), position: 0 })], 1);
    expect(a.attending.map((x) => x.pk)).toEqual([6]);
  });

  it("never seats more than capacity, whatever the input", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let trial = 0; trial < 300; trial++) {
      const n = 1 + Math.floor(rnd() * 25);
      const parties = Array.from({ length: n }, (_, i) =>
        party(i, { vip: rnd() < 0.2, plus_ones: Math.floor(rnd() * 5), replied_at: t(Math.floor(rnd() * 50)) }),
      );
      const cap = 1 + Math.floor(rnd() * 30);
      const a = allocate(parties, cap);
      expect(a.total).toBeLessThanOrEqual(cap);
      expect(a.attending.reduce((s, x) => s + x.seats, 0)).toBe(a.total);
      expect(a.attending.length + a.waitlisted.length).toBe(n);
    }
  });

  it("capacity 0 or no parties: nobody seated", () => {
    expect(allocate([party(1)], 0)).toEqual({ attending: [], waitlisted: [{ pk: 1, seats: 1 }], total: 0 });
    expect(allocate([], 10)).toEqual({ attending: [], waitlisted: [], total: 0 });
  });
});

const cg = (pk: number, status: CloseGuest["status"], o: Partial<CloseGuest> = {}): CloseGuest => ({
  pk,
  vip: false,
  status,
  plus_ones: 0,
  replied_at: status === "ACCEPTED" ? t(pk) : null,
  position: pk,
  ...o,
});

describe("computeClose", () => {
  it("maps every status to a final one and escalates silent VIPs only", () => {
    const r = computeClose(
      [
        cg(1, "ACCEPTED", { plus_ones: 1 }),
        cg(2, "DECLINED"),
        cg(3, "INVITED"),
        cg(4, "INVITED", { vip: true }),
        cg(5, "CLARIFYING", { vip: true }),
        cg(6, "ACCEPTED", { plus_ones: 5 }),
      ],
      4,
    );
    expect(r.outcomes).toEqual([
      { pk: 1, status: "ATTENDING", seats: 2, escalate: false },
      { pk: 2, status: "DECLINED", seats: 0, escalate: false },
      { pk: 3, status: "NO_REPLY", seats: 0, escalate: false },
      { pk: 4, status: "NO_REPLY", seats: 0, escalate: true },
      { pk: 5, status: "DECLINED", seats: 0, escalate: false },
      { pk: 6, status: "WAITLISTED", seats: 0, escalate: false },
    ]);
    expect(r.total).toBe(2);
  });
});

describe("reminderDue (max 2, gap since our last email, never after close)", () => {
  const close = t(40);
  const g = (o: Partial<Parameters<typeof reminderDue>[0]> = {}) => ({
    status: "INVITED" as const,
    invite_sent_at: t(0),
    reminders_sent: 0,
    last_email_at: t(0),
    ...o,
  });
  it("is due once the gap has passed since our last email", () => {
    expect(reminderDue(g(), 15, close, t(14))).toBe(false);
    expect(reminderDue(g(), 15, close, t(15))).toBe(true);
    expect(reminderDue(g({ reminders_sent: 1, last_email_at: t(15) }), 15, close, t(29))).toBe(false);
    expect(reminderDue(g({ reminders_sent: 1, last_email_at: t(15) }), 15, close, t(30))).toBe(true);
  });
  it("never a third reminder", () => {
    expect(reminderDue(g({ reminders_sent: 2, last_email_at: t(0) }), 15, close, t(39))).toBe(false);
  });
  it("never at or after the window closes", () => {
    expect(reminderDue(g(), 15, close, t(40))).toBe(false);
    expect(reminderDue(g(), 1, close, t(60))).toBe(false);
  });
  it("never to someone who replied, or whose invitation hasn't gone out", () => {
    for (const status of ["CLARIFYING", "ACCEPTED", "DECLINED"] as const) {
      expect(reminderDue(g({ status }), 15, close, t(20))).toBe(false);
    }
    expect(reminderDue(g({ invite_sent_at: null, last_email_at: null }), 15, close, t(20))).toBe(false);
  });
});

const hg = (guest_id: string, status: HeadcountGuest["status"], seats = 0, dietary = { guest: [] as string[], plus_ones: [] as string[][] }): HeadcountGuest => ({
  guest_id,
  status,
  seats,
  dietary,
});

describe("buildFinalHeadcount (spec 9.1, exact format)", () => {
  it("matches the brief's example exactly", () => {
    const m = buildFinalHeadcount("EV-01", [
      hg("G001", "ATTENDING", 2, { guest: ["vegetarian"], plus_ones: [[]] }),
      hg("G002", "DECLINED"),
      hg("G003", "WAITLISTED"),
      hg("G004", "NO_REPLY"),
    ]);
    expect(m.subject).toBe("[EV-01] Final headcount");
    expect(m.text).toBe(
      [
        "G001 | ATTENDING | 2",
        "G002 | DECLINED | 0",
        "G003 | WAITLISTED | 0",
        "G004 | NO_REPLY | 0",
        "",
        "Total headcount (including plus-ones): 2",
        "",
        "Dietary requirements:",
        "vegetarian: 1",
        "vegan: 0",
        "jain: 0",
        "gluten-free: 0",
        "dairy-free: 0",
        "nut-allergy: 0",
        "halal: 0",
        "no-beef: 0",
        "no-pork: 0",
        "eggless: 0",
        "other: 0",
        "none: 1",
      ].join("\n"),
    );
  });

  it("keeps file order, not status order", () => {
    const m = buildFinalHeadcount("EV-02", [hg("G009", "NO_REPLY"), hg("G001", "ATTENDING", 1)]);
    expect(m.text.split("\n").slice(0, 2)).toEqual(["G009 | NO_REPLY | 0", "G001 | ATTENDING | 1"]);
  });

  it("refuses to build with a non-final status (a bug, not a format)", () => {
    expect(() => buildFinalHeadcount("EV-01", [hg("G001", "INVITED" as never)])).toThrow(/final/);
  });
});

describe("countDietary (every seat of ATTENDING guests)", () => {
  it("counts each requirement per seat, 'none' for seats with none, and ignores non-attending guests", () => {
    const c = countDietary([
      hg("G1", "ATTENDING", 3, { guest: ["vegan", "nut-allergy"], plus_ones: [["vegan"]] }), // 3rd seat: none
      hg("G2", "ATTENDING", 1),
      hg("G3", "WAITLISTED", 0, { guest: ["jain"], plus_ones: [] }),
      hg("G4", "DECLINED", 0, { guest: ["halal"], plus_ones: [] }),
    ]);
    expect(c).toMatchObject({ vegan: 2, "nut-allergy": 1, none: 2, jain: 0, halal: 0 });
  });

  it("'all of us are jain' → every seat jain", () => {
    expect(countDietary([hg("G1", "ATTENDING", 3, { guest: ["jain"], plus_ones: [["jain"], ["jain"]] })])).toMatchObject({
      jain: 3,
      none: 0,
    });
  });

  it("reads stored dietary data defensively", () => {
    expect(parseStoredDietary([])).toEqual({ guest: [], plus_ones: [] });
    expect(parseStoredDietary(null)).toEqual({ guest: [], plus_ones: [] });
    expect(parseStoredDietary({ guest: ["veg", "x"], plus_ones: [["vegan"], "bad"] })).toEqual({
      guest: ["veg", "x"],
      plus_ones: [["vegan"], []],
    });
  });

  it("maps anything outside the vocabulary to 'other'", () => {
    expect(countDietary([hg("G1", "ATTENDING", 1, { guest: ["low sodium"], plus_ones: [] })]).other).toBe(1);
  });
});
