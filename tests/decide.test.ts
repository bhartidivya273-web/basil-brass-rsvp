import { describe, it, expect } from "vitest";
import { decide, type GuestState } from "@/lib/decide";
import { matchReplyToGuest, parseAddress, isBounce, type RunForMatching } from "@/lib/match";
import type { Interpretation } from "@/lib/interpretation";

const CLOSES = new Date("2026-12-01T10:15:00Z");
const BEFORE = new Date("2026-12-01T10:00:00Z");
const facts = (o: Partial<{ receivedAt: Date; optOut: boolean; now: Date }> = {}) => ({
  receivedAt: o.receivedAt ?? BEFORE,
  windowClosesAt: CLOSES,
  now: o.now ?? o.receivedAt ?? BEFORE,
  optOut: o.optOut ?? false,
});
const label = (intent: Interpretation["intent"], plus_ones = 0, extra: Partial<Interpretation> = {}): Interpretation => ({
  intent,
  plus_ones,
  guest_dietary: [],
  plus_one_dietary: Array.from({ length: plus_ones }, () => []),
  other_dietary: [],
  ...extra,
});
const invited: GuestState = { status: "INVITED", clarifications_sent: 0 };
const clarifying: GuestState = { status: "CLARIFYING", clarifications_sent: 1 };

describe("decide: every transition in spec section 6", () => {
  it("INVITED + accept → ACCEPTED with party and diets, reply time kept", () => {
    const d = decide(invited, facts(), label("accept", 1, { guest_dietary: ["vegetarian"], plus_one_dietary: [["vegan"]] }));
    expect(d).toEqual({
      action: "update",
      status: "ACCEPTED",
      opted_out: false,
      plus_ones: 1,
      dietary: { guest: ["vegetarian"], plus_ones: [["vegan"]] },
      dietary_other: [],
      replied_at: BEFORE,
      send: null,
      clarifications_sent: 0,
    });
  });

  it("INVITED + decline → DECLINED, no email", () => {
    expect(decide(invited, facts(), label("decline"))).toMatchObject({ action: "update", status: "DECLINED", send: null });
  });

  it("INVITED + unsubscribe (from Gemini) → DECLINED and opted out", () => {
    expect(decide(invited, facts(), label("unsubscribe"))).toMatchObject({
      status: "DECLINED",
      opted_out: true,
      send: null,
    });
  });

  it("INVITED + unclear (first time) → CLARIFYING and exactly one clarification", () => {
    expect(decide(invited, facts(), label("unclear"))).toMatchObject({
      status: "CLARIFYING",
      send: "CLARIFICATION",
      clarifications_sent: 1,
    });
  });

  it("unclear reply received before close but processed after it → DECLINED, no clarification", () => {
    const late = new Date(CLOSES.getTime() + 60_000);
    expect(decide(invited, facts({ now: late }), label("unclear"))).toMatchObject({
      action: "update",
      status: "DECLINED",
      send: null,
      clarifications_sent: 0,
    });
    // an accept received before close still counts even if processed after it
    expect(decide(invited, facts({ now: late }), label("accept", 1))).toMatchObject({ status: "ACCEPTED", plus_ones: 1 });
  });

  it("CLARIFYING + unclear again → DECLINED, no second clarification", () => {
    expect(decide(clarifying, facts(), label("unclear"))).toMatchObject({
      status: "DECLINED",
      send: null,
      clarifications_sent: 1,
    });
  });

  it("CLARIFYING + accept or decline resolves normally", () => {
    expect(decide(clarifying, facts(), label("accept", 2))).toMatchObject({ status: "ACCEPTED", plus_ones: 2 });
    expect(decide(clarifying, facts(), label("decline"))).toMatchObject({ status: "DECLINED" });
  });

  it("an INVITED guest who was somehow already clarified is not clarified twice", () => {
    expect(decide({ status: "INVITED", clarifications_sent: 1 }, facts(), label("unclear"))).toMatchObject({
      status: "DECLINED",
      send: null,
    });
  });

  it("opt-out phrase decides without Gemini, from INVITED, CLARIFYING or ACCEPTED", () => {
    for (const g of [invited, clarifying, { status: "ACCEPTED", clarifications_sent: 0 } as GuestState]) {
      expect(decide(g, facts({ optOut: true }), null)).toMatchObject({
        action: "update",
        status: "DECLINED",
        opted_out: true,
        send: null,
      });
    }
  });

  it("asks for a label when one is needed", () => {
    expect(decide(invited, facts(), null)).toEqual({ action: "needs_label" });
    expect(decide(clarifying, facts(), null)).toEqual({ action: "needs_label" });
  });

  it.each(["DECLINED", "ATTENDING", "WAITLISTED", "NO_REPLY"] as const)(
    "a %s guest is final: any reply, even an opt-out, changes nothing",
    (status) => {
      const g = { status, clarifications_sent: 0 };
      expect(decide(g, facts(), label("accept", 3))).toEqual({ action: "ignore", reason: "final" });
      expect(decide(g, facts({ optOut: true }), null)).toEqual({ action: "ignore", reason: "final" });
    },
  );

  it("ACCEPTED is final for anything but an opt-out", () => {
    const g: GuestState = { status: "ACCEPTED", clarifications_sent: 0 };
    expect(decide(g, facts(), label("decline"))).toEqual({ action: "ignore", reason: "final" });
    expect(decide(g, facts(), null)).toEqual({ action: "ignore", reason: "final" });
  });

  it("a reply received at or after the window closes is late and changes nothing", () => {
    expect(decide(invited, facts({ receivedAt: CLOSES }), label("accept"))).toEqual({ action: "ignore", reason: "late" });
    expect(decide(invited, facts({ receivedAt: new Date(CLOSES.getTime() + 1) , optOut: true }), null)).toEqual({
      action: "ignore",
      reason: "late",
    });
  });
});

describe("reply matching", () => {
  const runs: RunForMatching[] = [
    // newest first
    { eventPk: 3, event_id: "EV-02", guests: [{ pk: 31, email: "neha@example.com" }] },
    { eventPk: 2, event_id: "EV-01", guests: [{ pk: 21, email: "Neha@Example.com" }, { pk: 22, email: "arjun@example.com" }] },
  ];

  it("parses the address out of a From header", () => {
    expect(parseAddress('"Neha Joshi" <Neha@Example.com>')).toBe("neha@example.com");
    expect(parseAddress("arjun@example.com")).toBe("arjun@example.com");
  });

  it("uses the [EV-xx] tag to pick the event when the sender is in several", () => {
    expect(matchReplyToGuest("Re: [EV-01] You're invited", "Neha <neha@example.com>", runs)).toEqual({ eventPk: 2, guestPk: 21 });
    expect(matchReplyToGuest("Re: [EV-02] You're invited", "neha@example.com", runs)).toEqual({ eventPk: 3, guestPk: 31 });
  });

  it("falls back to the sender's address (newest event first) when there is no tag", () => {
    expect(matchReplyToGuest("Re: dinner", "neha@example.com", runs)).toEqual({ eventPk: 3, guestPk: 31 });
    expect(matchReplyToGuest("hello", "arjun@example.com", runs)).toEqual({ eventPk: 2, guestPk: 22 });
  });

  it("falls back to the address when the tag names an event the sender isn't in", () => {
    expect(matchReplyToGuest("Re: [EV-02] hi", "arjun@example.com", runs)).toEqual({ eventPk: 2, guestPk: 22 });
  });

  it("matches by a quoted Message-ID first, whatever the sender address", () => {
    const toGuest = new Map([["<inv-22@mail.gmail.com>", 22]]);
    expect(
      matchReplyToGuest("Re: hello", "someone-else@example.com", runs, {
        references: ["<unknown@x>", "<inv-22@mail.gmail.com>"],
        toGuest,
      }),
    ).toEqual({ eventPk: 2, guestPk: 22 });
    // a reference to a guest in no running event falls back to the normal rules
    expect(
      matchReplyToGuest("Re: [EV-02] hi", "neha@example.com", runs, { references: ["<x@y>"], toGuest: new Map([["<x@y>", 999]]) }),
    ).toEqual({ eventPk: 3, guestPk: 31 });
  });

  it("ignores senders in no guest list, even with a valid tag", () => {
    expect(matchReplyToGuest("Re: [EV-01] You're invited", "stranger@example.com", runs)).toBeNull();
  });

  it("recognises bounces", () => {
    expect(isBounce("Mail Delivery Subsystem <mailer-daemon@googlemail.com>")).toBe(true);
    expect(isBounce("postmaster@example.com")).toBe(true);
    expect(isBounce("neha@example.com")).toBe(false);
  });
});
