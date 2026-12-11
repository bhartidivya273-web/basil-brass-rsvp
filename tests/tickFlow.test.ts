import { describe, it, expect, beforeEach } from "vitest";
import { CLOSE_GRACE_MS, runTick, type TickDeps } from "@/lib/tickFlow";
import type { ActiveGuest, ActiveRun, AppliedReply, OutgoingLog, SeenMessage, SentEffect, TickStore } from "@/lib/store";
import type { Inbox, InboxMessage } from "@/lib/gmailRead";
import type { Interpreter } from "@/lib/gemini";
import type { Interpretation } from "@/lib/interpretation";
import type { Mailer, OutgoingEmail } from "@/lib/types";

const T0 = new Date("2026-12-01T09:30:00Z");
const CLOSES = new Date("2026-12-01T10:15:00Z");
const NOW = new Date("2026-12-01T10:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

class FakeStore implements TickStore {
  locked = false;
  runs: ActiveRun[] = [];
  known = new Set<string>();
  seen: SeenMessage[] = [];
  applied: AppliedReply[] = [];
  invites: { guestPk: number; log: OutgoingLog }[] = [];
  unlocks = 0;
  async tryLock() {
    if (this.locked) return false;
    this.locked = true;
    return true;
  }
  async unlock() {
    this.locked = false;
    this.unlocks++;
  }
  async activeRuns() {
    return structuredClone(this.runs);
  }
  async knownMessageIds(ids: string[]) {
    return new Set(ids.filter((i) => this.known.has(i)));
  }
  async recordSeen(m: SeenMessage) {
    this.seen.push(m);
    this.known.add(m.gmailId);
  }
  async applyReply(a: AppliedReply) {
    this.applied.push(a);
    this.known.add(a.reply.gmailId);
    if (a.clarification) this.known.add(a.clarification.messageId);
    for (const r of this.runs)
      for (const g of r.guests)
        if (g.pk === a.guestPk)
          Object.assign(g, {
            status: a.status,
            clarifications_sent: a.clarifications_sent,
            plus_ones: a.plus_ones,
            dietary: a.dietary,
            replied_at: a.replied_at,
          });
  }
  closes: number[] = [];
  async closeRun(eventPk: number, outcomes: { pk: number; status: string; seats: number }[]) {
    const r = this.runs.find((x) => x.eventPk === eventPk);
    if (!r || r.status !== "RUNNING") return false;
    r.status = "CLOSED";
    for (const o of outcomes) {
      const g = r.guests.find((x) => x.pk === o.pk)!;
      g.status = o.status as ActiveGuest["status"];
      g.seats = o.seats;
    }
    this.closes.push(eventPk);
    return true;
  }
  async outgoingReferences(eventPks: number[]) {
    const m = new Map<string, number>();
    const logs = [...this.invites.map((i) => i.log), ...this.marks.map((x) => x.log)];
    for (const l of logs) if (l.rfcMessageId && l.guestPk && eventPks.includes(l.eventPk ?? -1)) m.set(l.rfcMessageId, l.guestPk);
    for (const a of this.applied) if (a.clarification?.rfcMessageId) m.set(a.clarification.rfcMessageId, a.guestPk);
    return m;
  }
  marks: { effect: SentEffect; log: OutgoingLog }[] = [];
  async markSent(effect: SentEffect, when: Date, log: OutgoingLog) {
    this.marks.push({ effect, log });
    if (log.messageId) this.known.add(log.messageId);
    for (const r of this.runs) {
      if (effect.kind === "final" && r.eventPk === effect.eventPk) r.final_sent = true;
      for (const g of r.guests) {
        if (effect.kind === "final" || g.pk !== effect.guestPk) continue;
        if (effect.kind === "reminder") Object.assign(g, { reminders_sent: g.reminders_sent + 1, last_email_at: when });
        if (effect.kind === "escalation") g.escalated = true;
        if (effect.kind === "close_email") g.close_email_sent = true;
      }
    }
  }
  async recordInviteSent(guestPk: number, when: Date, log: OutgoingLog) {
    this.invites.push({ guestPk, log });
    if (log.messageId) this.known.add(log.messageId);
    for (const r of this.runs) for (const g of r.guests) if (g.pk === guestPk) g.invite_sent_at = when;
  }
}

class FakeInbox implements Inbox {
  msgs = new Map<string, InboxMessage>();
  metaCalls: string[] = [];
  add(id: string, from: string, subject: string, text: string, receivedAt = at(10), ours = false, references: string[] = []) {
    this.msgs.set(id, { id, from, subject, text, receivedAt, ours, references });
  }
  async listSince(after: Date) {
    return [...this.msgs.values()]
      .filter((m) => m.receivedAt > after)
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      .map((m) => m.id);
  }
  async getMeta(id: string) {
    this.metaCalls.push(id);
    const { text: _t, ...meta } = this.msgs.get(id)!;
    return meta;
  }
  async getFull(id: string) {
    return this.msgs.get(id)!;
  }
}

class FakeMailer implements Mailer {
  sent: OutgoingEmail[] = [];
  fail = false;
  failTo = new Set<string>();
  async send(m: OutgoingEmail) {
    if (this.fail || this.failTo.has(m.to)) throw new Error("send failed");
    this.sent.push(m);
    return { messageId: `out-${this.sent.length}`, rfcMessageId: `<rfc-${this.sent.length}@test>` };
  }
}

const L = (intent: Interpretation["intent"], plus_ones = 0, extra: Partial<Interpretation> = {}): Interpretation => ({
  intent,
  plus_ones,
  guest_dietary: [],
  plus_one_dietary: Array.from({ length: plus_ones }, () => []),
  other_dietary: [],
  ...extra,
});

class FakeInterpreter implements Interpreter {
  calls: string[] = [];
  answers: Record<string, Interpretation | "throw"> = {};
  async interpret(text: string) {
    this.calls.push(text);
    const a = this.answers[text];
    if (!a || a === "throw") throw new Error("Gemini down");
    return a;
  }
}

let store: FakeStore;
let inbox: FakeInbox;
let mailer: FakeMailer;
let gemini: FakeInterpreter;
let deps: TickDeps;

type GuestSpec = { pk: number; guest_id: string; email: string; status?: string; invited?: boolean } & Partial<
  Omit<ActiveGuest, "status">
>;

function run(guests: GuestSpec[], o: Partial<ActiveRun> = {}): ActiveRun {
  return {
    eventPk: 1,
    event_id: "EV-01",
    name: "Annual Client Dinner",
    status: "RUNNING",
    t0: T0,
    window_closes_at: CLOSES,
    capacity: 60,
    host_email: "host@example.com",
    reminder_gap_minutes: 1000, // no reminders unless a test asks for them
    final_sent: false,
    ...o,
    guests: guests.map(({ status, invited, ...g }, i) => ({
      name: `Guest ${g.guest_id}`,
      clarifications_sent: 0,
      invite_sent_at: invited === false ? null : T0,
      vip: false,
      position: i,
      plus_ones: 0,
      seats: 0,
      dietary: { guest: [], plus_ones: [] },
      replied_at: null,
      reminders_sent: 0,
      last_email_at: invited === false ? null : T0,
      escalated: false,
      close_email_sent: false,
      ...g,
      status: (status ?? "INVITED") as ActiveGuest["status"],
    })),
  };
}

beforeEach(() => {
  store = new FakeStore();
  inbox = new FakeInbox();
  mailer = new FakeMailer();
  gemini = new FakeInterpreter();
  store.runs = [
    run([
      { pk: 11, guest_id: "G001", email: "neha@example.com" },
      { pk: 12, guest_id: "G002", email: "arjun@example.com" },
      { pk: 13, guest_id: "G003", email: "priya@example.com", status: "DECLINED" },
    ]),
  ];
  deps = { store, inbox, mailer, interpreter: gemini, now: () => NOW, minGapMs: 0 };
});

describe("runTick: housekeeping", () => {
  it("does nothing if another tick holds the lock", async () => {
    store.locked = true;
    inbox.add("m1", "neha@example.com", "Re: [EV-01]", "yes");
    const r = await runTick(deps);
    expect(r).toMatchObject({ ran: false });
    expect(inbox.metaCalls).toEqual([]);
  });

  it("always releases the lock, even when the inbox fails", async () => {
    inbox.listSince = async () => {
      throw new Error("Gmail read failed (403)");
    };
    const r = await runTick(deps);
    expect(r.ran).toBe(true);
    expect(r.errors[0]).toMatch(/403/);
    expect(store.locked).toBe(false);
  });

  it("retries queued invitations while the window is open, with the right subject and reply-by", async () => {
    store.runs = [run([{ pk: 21, guest_id: "G001", email: "neha@example.com", invited: false }])];
    const r = await runTick(deps);
    expect(r.invites_sent).toBe(1);
    expect(mailer.sent[0]).toMatchObject({
      to: "neha@example.com",
      subject: "[EV-01] You're invited: Annual Client Dinner. Will you join us?",
    });
    expect(mailer.sent[0].text).toContain("Please reply by 3:45 pm IST on Tue 1 Dec 2026.");
    expect(store.invites[0]).toMatchObject({ guestPk: 21, log: { kind: "INVITATION", messageId: "out-1" } });
  });

  it("does not send queued invitations after the window has closed", async () => {
    store.runs = [run([{ pk: 21, guest_id: "G001", email: "neha@example.com", invited: false }])];
    const r = await runTick({ ...deps, now: () => CLOSES });
    expect(r.invites_sent).toBe(0);
    // The event closes (the host gets the Final headcount), but the guest gets no invitation.
    expect(mailer.sent.filter((m) => m.to === "neha@example.com")).toEqual([]);
  });
});

describe("runTick: which messages count as replies", () => {
  it("skips our own mail (marker header) without reading or interpreting it", async () => {
    inbox.add("own", "neha@example.com", "[EV-01] You're invited", "Dear Neha", at(0), true);
    const r = await runTick(deps);
    expect(store.seen).toEqual([expect.objectContaining({ gmailId: "own", kind: "OURS" })]);
    expect(gemini.calls).toEqual([]);
    expect(r.replies_processed).toBe(0);
  });

  it("never re-reads a message it already knows", async () => {
    inbox.add("m1", "neha@example.com", "Re: [EV-01]", "yes");
    store.known.add("m1");
    await runTick(deps);
    expect(inbox.metaCalls).toEqual([]);
  });

  it("logs bounces and unknown senders without keeping their content", async () => {
    inbox.add("b1", "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", "Delivery failed", "x");
    inbox.add("u1", "stranger@example.com", "Re: [EV-01] hello", "secret stuff");
    await runTick(deps);
    expect(store.seen).toEqual(
      expect.arrayContaining([
        { gmailId: "b1", kind: "BOUNCE", receivedAt: at(10) },
        { gmailId: "u1", kind: "UNKNOWN_SENDER", receivedAt: at(10) },
      ]),
    );
    expect(gemini.calls).toEqual([]);
  });
});

describe("runTick: applying replies", () => {
  it("accept: stripped text goes to Gemini, and the guest becomes ACCEPTED with the party size", async () => {
    inbox.add("m1", "Neha <neha@example.com>", "Re: [EV-01] You're invited", "Yes, with my wife\n\nOn Tue wrote:\n> invite");
    gemini.answers["Yes, with my wife"] = L("accept", 1);
    const r = await runTick(deps);
    expect(gemini.calls).toEqual(["Yes, with my wife"]);
    expect(store.applied[0]).toMatchObject({
      guestPk: 11,
      status: "ACCEPTED",
      plus_ones: 1,
      replied_at: at(10),
      clarification: null,
      reply: { gmailId: "m1", body: "Yes, with my wife" },
    });
    expect(r).toMatchObject({ replies_processed: 1, clarifications_sent: 0 });
    expect(mailer.sent).toEqual([]);
  });

  it("maybe → exactly one clarification; still unclear → DECLINED with no more email", async () => {
    inbox.add("m1", "arjun@example.com", "Re: [EV-01]", "maybe, let me check");
    gemini.answers["maybe, let me check"] = L("unclear");
    await runTick(deps);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({
      to: "arjun@example.com",
      subject: "[EV-01] Quick check: are you coming to Annual Client Dinner?",
    });
    expect(store.applied[0]).toMatchObject({
      status: "CLARIFYING",
      clarifications_sent: 1,
      clarification: { messageId: "out-1", to: "arjun@example.com" },
    });

    inbox.add("m2", "arjun@example.com", "Re: [EV-01] Quick check", "still not sure", at(20));
    gemini.answers["still not sure"] = L("unclear");
    await runTick(deps);
    expect(mailer.sent).toHaveLength(1);
    expect(store.applied[1]).toMatchObject({ status: "DECLINED", clarification: null });
  });

  it("opt-out: decided in code, Gemini never called, nothing sent", async () => {
    inbox.add("m1", "neha@example.com", "Re: [EV-01]", "Please stop emailing me.");
    await runTick(deps);
    expect(gemini.calls).toEqual([]);
    expect(store.applied[0]).toMatchObject({ status: "DECLINED", opted_out: true });
    expect(mailer.sent).toEqual([]);
  });

  it("a reply from a guest who already declined is logged and changes nothing", async () => {
    inbox.add("m1", "priya@example.com", "Re: [EV-01]", "actually yes!");
    await runTick(deps);
    expect(store.applied).toEqual([]);
    expect(store.seen[0]).toMatchObject({ gmailId: "m1", kind: "AFTER_FINAL", guestPk: 13, body: "actually yes!" });
    expect(gemini.calls).toEqual([]);
  });

  it("a reply received after the window closed is logged as LATE and changes nothing", async () => {
    inbox.add("m1", "neha@example.com", "Re: [EV-01]", "yes", new Date(CLOSES.getTime() + 60_000));
    await runTick({ ...deps, now: () => new Date(CLOSES.getTime() + 120_000) });
    expect(store.applied).toEqual([]);
    expect(store.seen[0]).toMatchObject({ kind: "LATE", guestPk: 11 });
  });

  it("two replies from one guest in one tick are applied in order", async () => {
    inbox.add("m1", "arjun@example.com", "Re: [EV-01]", "maybe", at(5));
    inbox.add("m2", "arjun@example.com", "Re: [EV-01]", "yes, just me", at(6));
    gemini.answers["maybe"] = L("unclear");
    gemini.answers["yes, just me"] = L("accept");
    await runTick(deps);
    expect(store.applied.map((a) => a.status)).toEqual(["CLARIFYING", "ACCEPTED"]);
  });
});

describe("runTick: failures are retried, never half-applied", () => {
  it("Gemini down: nothing recorded, reply waits, and is processed on a later tick", async () => {
    inbox.add("m1", "neha@example.com", "Re: [EV-01]", "yes");
    gemini.answers["yes"] = "throw";
    const r1 = await runTick(deps);
    expect(store.applied).toEqual([]);
    expect(store.known.has("m1")).toBe(false);
    expect(r1.waiting).toBe(1);
    expect(r1.errors[0]).toMatch(/Gemini down/);

    gemini.answers["yes"] = L("accept");
    await runTick(deps);
    expect(store.applied[0]).toMatchObject({ status: "ACCEPTED" });
  });

  it("clarification send fails: nothing recorded, so the reply is retried", async () => {
    inbox.add("m1", "arjun@example.com", "Re: [EV-01]", "maybe");
    gemini.answers["maybe"] = L("unclear");
    mailer.fail = true;
    const r = await runTick(deps);
    expect(store.applied).toEqual([]);
    expect(r.waiting).toBe(1);
    mailer.fail = false;
    await runTick(deps);
    expect(store.applied[0]).toMatchObject({ status: "CLARIFYING", clarification: { messageId: "out-1" } });
  });

  it("without a Gemini key, opt-outs still work and other replies wait", async () => {
    inbox.add("m1", "neha@example.com", "Re: [EV-01]", "unsubscribe");
    inbox.add("m2", "arjun@example.com", "Re: [EV-01]", "yes");
    const r = await runTick({ ...deps, interpreter: null });
    expect(store.applied.map((a) => a.guestPk)).toEqual([11]);
    expect(r.waiting).toBe(1);
  });

  it("stops starting new replies when the time budget is used up; they wait for the next tick", async () => {
    let clock = NOW.getTime();
    gemini.interpret = async (text: string) => {
      clock += 20_000; // each Gemini call takes 20 s
      gemini.calls.push(text);
      return L("decline");
    };
    store.runs = [
      run(Array.from({ length: 4 }, (_, i) => ({ pk: 200 + i, guest_id: `G${i}`, email: `h${i}@example.com` }))),
    ];
    for (let i = 0; i < 4; i++) inbox.add(`n${i}`, `h${i}@example.com`, "Re: [EV-01]", `no ${i}`, at(1 + i));
    const r = await runTick({ ...deps, now: () => new Date(clock), limits: { replyBudgetMs: 30_000, concurrency: 1 } });
    expect(r.replies_processed).toBe(2); // started at 0 s and 20 s; the third would start at 40 s
    expect(r.waiting).toBe(2);
  });

  it("handles different guests' replies in parallel", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    gemini.interpret = async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return L("decline");
    };
    store.runs = [
      run(Array.from({ length: 6 }, (_, i) => ({ pk: 300 + i, guest_id: `G${i}`, email: `p${i}@example.com` }))),
    ];
    for (let i = 0; i < 6; i++) inbox.add(`p${i}`, `p${i}@example.com`, "Re: [EV-01]", `no ${i}`, at(1 + i));
    const r = await runTick({ ...deps, limits: { concurrency: 4 } });
    expect(r.replies_processed).toBe(6);
    expect(maxInFlight).toBe(4);
  });

  it("if a guest's earlier reply fails, their later reply waits too (order is kept)", async () => {
    inbox.add("m1", "arjun@example.com", "Re: [EV-01]", "maybe", at(5));
    inbox.add("m2", "arjun@example.com", "Re: [EV-01]", "yes", at(6));
    gemini.answers["maybe"] = "throw";
    gemini.answers["yes"] = L("accept");
    const r = await runTick(deps);
    expect(store.applied).toEqual([]);
    expect(r.waiting).toBe(2);
  });

  it("interprets at most 10 replies per tick, earliest first; the rest wait", async () => {
    store.runs = [
      run(Array.from({ length: 12 }, (_, i) => ({ pk: 100 + i, guest_id: `G${i}`, email: `g${i}@example.com` }))),
    ];
    for (let i = 0; i < 12; i++) {
      inbox.add(`m${i}`, `g${i}@example.com`, "Re: [EV-01]", `no ${i}`, at(1 + i));
      gemini.answers[`no ${i}`] = L("decline");
    }
    const r = await runTick(deps);
    expect(r.replies_processed).toBe(10);
    expect(r.waiting).toBe(2);
    expect(store.applied.map((a) => a.guestPk)).toEqual(Array.from({ length: 10 }, (_, i) => 100 + i));
    await runTick(deps);
    expect(store.applied).toHaveLength(12);
  });
});

describe("runTick: reminders (max 2, only while the window is open)", () => {
  it("sends the first after the gap, the second after another gap, never a third", async () => {
    store.runs = [run([{ pk: 11, guest_id: "G001", email: "neha@example.com" }], { reminder_gap_minutes: 15 })];
    const tickAt = (min: number) => runTick({ ...deps, now: () => at(min) });

    expect((await tickAt(14)).reminders_sent).toBe(0);
    expect((await tickAt(15)).reminders_sent).toBe(1);
    expect(mailer.sent[0]).toMatchObject({
      to: "neha@example.com",
      subject: "[EV-01] Reminder: are you joining us at Annual Client Dinner?",
    });
    expect(mailer.sent[0].text).toContain("Please reply by 3:45 pm IST on Tue 1 Dec 2026.");
    expect((await tickAt(29)).reminders_sent).toBe(0);
    expect((await tickAt(30)).reminders_sent).toBe(1);
    expect((await tickAt(44)).reminders_sent).toBe(0); // two sent already
    expect(store.marks.filter((m) => m.effect.kind === "reminder")).toHaveLength(2);
  });

  it("never reminds a guest who has replied", async () => {
    store.runs = [
      run([{ pk: 11, guest_id: "G001", email: "neha@example.com", status: "CLARIFYING" }], { reminder_gap_minutes: 1 }),
    ];
    const r = await runTick({ ...deps, now: () => at(30) });
    expect(r.reminders_sent).toBe(0);
  });

  // Live bug, 11 Dec: Gmail search hadn't indexed a 12-second-old "yes" yet, so the guest got a
  // reminder right after replying. The thread is now checked directly before each reminder.
  describe("a reply Gmail search hasn't shown yet", () => {
    const setup = (threadsHaveReply: (ids: string[]) => Promise<boolean>) => {
      store.runs = [run([{ pk: 11, guest_id: "G001", email: "neha@example.com" }], { reminder_gap_minutes: 15 })];
      const asked: number[] = [];
      const seenIds: string[][] = [];
      const s = Object.assign(Object.create(store), {
        outgoingGmailIds: async (pk: number) => (asked.push(pk), ["gm-invite-11"]),
      });
      const i = Object.assign(Object.create(inbox), {
        threadsHaveReply: async (ids: string[]) => (seenIds.push(ids), threadsHaveReply(ids)),
      });
      return { d: { ...deps, store: s, inbox: i, now: () => at(15) }, asked, seenIds };
    };

    it("holds the reminder back when the guest's thread already has a reply", async () => {
      const { d, asked, seenIds } = setup(async () => true);
      const r = await runTick(d);
      expect(r.reminders_sent).toBe(0);
      expect(r.reminders_skipped).toBe(1);
      expect(asked).toEqual([11]);
      expect(seenIds).toEqual([["gm-invite-11"]]);
      expect(mailer.sent).toHaveLength(0);
    });

    it("still reminds when the thread has no reply", async () => {
      const { d } = setup(async () => false);
      expect((await runTick(d)).reminders_sent).toBe(1);
    });

    it("still reminds if the thread can't be read (the old behaviour)", async () => {
      const { d } = setup(async () => {
        throw new Error("Gmail read failed (500)");
      });
      expect((await runTick(d)).reminders_sent).toBe(1);
    });
  });
});

describe("runTick: closing the window", () => {
  const AFTER = new Date(CLOSES.getTime() + 60_000);
  const setup = () => {
    store.runs = [
      run(
        [
          { pk: 1, guest_id: "G001", email: "g1@example.com", vip: true, status: "ACCEPTED", plus_ones: 1,
            replied_at: at(20), dietary: { guest: ["vegetarian"], plus_ones: [[]] } },
          { pk: 2, guest_id: "G002", email: "g2@example.com", status: "ACCEPTED", plus_ones: 3, replied_at: at(5) },
          { pk: 3, guest_id: "G003", email: "g3@example.com", status: "ACCEPTED", replied_at: at(10),
            dietary: { guest: ["jain"], plus_ones: [] } },
          { pk: 4, guest_id: "G004", email: "g4@example.com", vip: true, status: "INVITED", name: "Vikram Shah" },
          { pk: 5, guest_id: "G005", email: "g5@example.com", status: "DECLINED" },
          { pk: 6, guest_id: "G006", email: "g6@example.com", status: "CLARIFYING" },
          { pk: 7, guest_id: "G007", email: "g7@example.com", status: "INVITED" },
        ],
        { capacity: 4 },
      ),
    ];
  };

  it("seats, escalates, sends the exact Final headcount, then confirmations and waitlist, nobody else", async () => {
    setup();
    const r = await runTick({ ...deps, now: () => AFTER });
    expect(r.closed).toEqual(["EV-01"]);
    expect(r.final_sent).toEqual(["EV-01"]);

    expect(mailer.sent.map((m) => [m.to, m.subject])).toEqual([
      ["host@example.com", "[EV-01] ESCALATION [G004]"],
      ["host@example.com", "[EV-01] Final headcount"],
      ["g1@example.com", "[EV-01] You're confirmed for Annual Client Dinner"],
      ["g2@example.com", "[EV-01] You're on the waitlist for Annual Client Dinner"],
      ["g3@example.com", "[EV-01] You're confirmed for Annual Client Dinner"],
    ]);
    const final = mailer.sent[1].text;
    expect(final).toBe(
      [
        "G001 | ATTENDING | 2",
        "G002 | WAITLISTED | 0",
        "G003 | ATTENDING | 1",
        "G004 | NO_REPLY | 0",
        "G005 | DECLINED | 0",
        "G006 | DECLINED | 0",
        "G007 | NO_REPLY | 0",
        "",
        "Total headcount (including plus-ones): 3",
        "",
        "Dietary requirements:",
        "vegetarian: 1",
        "vegan: 0",
        "jain: 1",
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
    expect(mailer.sent[0].text).toContain("Name: Vikram Shah");
    expect(mailer.sent[2].text).toContain("Seats reserved: 2 (you and 1 guest).");
  });

  it("a second tick sends nothing again", async () => {
    setup();
    await runTick({ ...deps, now: () => AFTER });
    const count = mailer.sent.length;
    const r = await runTick({ ...deps, now: () => new Date(AFTER.getTime() + 120_000) });
    expect(mailer.sent.length).toBe(count);
    expect(r.closed).toEqual([]);
    expect(store.closes).toEqual([1]);
  });

  it("a reply received before close and processed in the closing tick still counts", async () => {
    store.runs = [run([{ pk: 11, guest_id: "G001", email: "neha@example.com" }])];
    inbox.add("m1", "neha@example.com", "Re: [EV-01]", "yes, just me", at(40));
    gemini.answers["yes, just me"] = L("accept");
    await runTick({ ...deps, now: () => AFTER });
    expect(mailer.sent.find((m) => m.subject === "[EV-01] Final headcount")!.text).toMatch(/^G001 \| ATTENDING \| 1$/m);
  });

  it("waits for a pre-close reply it can't read yet, then closes after the grace period", async () => {
    store.runs = [run([{ pk: 11, guest_id: "G001", email: "neha@example.com" }])];
    inbox.add("m1", "neha@example.com", "Re: [EV-01]", "yes", at(40));
    gemini.answers["yes"] = "throw";
    expect((await runTick({ ...deps, now: () => AFTER })).closed).toEqual([]);
    const late = new Date(CLOSES.getTime() + CLOSE_GRACE_MS);
    expect((await runTick({ ...deps, now: () => late })).closed).toEqual(["EV-01"]);
  });

  it("the Final headcount waits until every escalation has gone; nothing is sent twice", async () => {
    setup();
    mailer.failTo.add("host@example.com");
    const r1 = await runTick({ ...deps, now: () => AFTER });
    expect(r1.closed).toEqual(["EV-01"]);
    expect(r1.final_sent).toEqual([]);
    expect(mailer.sent.some((m) => m.to === "host@example.com")).toBe(false);

    mailer.failTo.clear();
    const r2 = await runTick({ ...deps, now: () => new Date(AFTER.getTime() + 120_000) });
    expect(r2.escalations_sent).toBe(1);
    expect(r2.final_sent).toEqual(["EV-01"]);
    const hostMail = mailer.sent.filter((m) => m.to === "host@example.com").map((m) => m.subject);
    expect(hostMail).toEqual(["[EV-01] ESCALATION [G004]", "[EV-01] Final headcount"]);
    // guest emails went out in the first tick and are not repeated
    expect(mailer.sent.filter((m) => m.to === "g1@example.com")).toHaveLength(1);
  });

  it("a failed confirmation is retried on the next tick", async () => {
    setup();
    mailer.failTo.add("g3@example.com");
    await runTick({ ...deps, now: () => AFTER });
    mailer.failTo.clear();
    const r = await runTick({ ...deps, now: () => new Date(AFTER.getTime() + 120_000) });
    expect(r.confirmations_sent).toBe(1);
    expect(mailer.sent.filter((m) => m.to === "g3@example.com")).toHaveLength(1);
    expect(mailer.sent.filter((m) => m.subject === "[EV-01] Final headcount")).toHaveLength(1);
  });

  it("does not close before the window closes", async () => {
    setup();
    const r = await runTick({ ...deps, now: () => new Date(CLOSES.getTime() - 1000) });
    expect(r.closed).toEqual([]);
  });
});

describe("runTick: replies from a different address (e.g. Gmail plus-addressing)", () => {
  it("matches by the Message-ID the reply quotes, not the sender", async () => {
    store.runs = [
      run([
        { pk: 41, guest_id: "G001", email: "divya+g1@example.com", invited: false },
        { pk: 42, guest_id: "G002", email: "divya+g2@example.com", invited: false },
      ]),
    ];
    await runTick(deps); // sends both invitations: <rfc-1@test> to G001, <rfc-2@test> to G002
    expect(mailer.sent.map((m) => m.to)).toEqual(["divya+g1@example.com", "divya+g2@example.com"]);

    // Both replies come from the plain address, which is on no guest list.
    inbox.add("r1", "Divya <divya@example.com>", "Re: [EV-01] You're invited", "no thanks", at(11), false, ["<rfc-2@test>"]);
    inbox.add("r2", "divya@example.com", "Re: [EV-01] You're invited", "yes!", at(12), false, ["<rfc-1@test>"]);
    gemini.answers["no thanks"] = L("decline");
    gemini.answers["yes!"] = L("accept");
    await runTick(deps);
    expect(store.applied.map((a) => [a.guestPk, a.status])).toEqual([
      [42, "DECLINED"],
      [41, "ACCEPTED"],
    ]);
  });

  it("a reply to a clarification is matched to that guest too", async () => {
    store.runs = [run([{ pk: 51, guest_id: "G001", email: "divya+g1@example.com" }])];
    store.invites.push({
      guestPk: 51,
      log: { eventPk: 1, guestPk: 51, kind: "INVITATION", to: "divya+g1@example.com", subject: "s", text: "t", messageId: "i1", rfcMessageId: "<inv-51@test>" },
    });
    inbox.add("r1", "divya@example.com", "Re: [EV-01] You're invited", "maybe", at(11), false, ["<inv-51@test>"]);
    gemini.answers["maybe"] = L("unclear");
    await runTick(deps);
    const clarRef = store.applied[0].clarification!.rfcMessageId!;
    inbox.add("r2", "divya@example.com", "Re: [EV-01] Quick check", "yes, just me", at(13), false, [clarRef, "<inv-51@test>"]);
    gemini.answers["yes, just me"] = L("accept");
    await runTick(deps);
    expect(store.applied.map((a) => a.status)).toEqual(["CLARIFYING", "ACCEPTED"]);
  });
});
