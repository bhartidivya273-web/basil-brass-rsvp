import { describe, it, expect, beforeEach } from "vitest";
import { runTick, type TickDeps } from "@/lib/tickFlow";
import type { ActiveRun, AppliedReply, OutgoingLog, SeenMessage, TickStore } from "@/lib/store";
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
        if (g.pk === a.guestPk) Object.assign(g, { status: a.status, clarifications_sent: a.clarifications_sent });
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
  add(id: string, from: string, subject: string, text: string, receivedAt = at(10), ours = false) {
    this.msgs.set(id, { id, from, subject, text, receivedAt, ours });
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
  async send(m: OutgoingEmail) {
    if (this.fail) throw new Error("send failed");
    this.sent.push(m);
    return { messageId: `out-${this.sent.length}` };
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

function run(guests: { pk: number; guest_id: string; email: string; status?: string; invited?: boolean }[]): ActiveRun {
  return {
    eventPk: 1,
    event_id: "EV-01",
    name: "Annual Client Dinner",
    status: "RUNNING",
    t0: T0,
    window_closes_at: CLOSES,
    guests: guests.map((g) => ({
      pk: g.pk,
      guest_id: g.guest_id,
      name: `Guest ${g.guest_id}`,
      email: g.email,
      status: (g.status ?? "INVITED") as ActiveRun["guests"][number]["status"],
      clarifications_sent: 0,
      invite_sent_at: g.invited === false ? null : T0,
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
    expect(mailer.sent).toEqual([]);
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
