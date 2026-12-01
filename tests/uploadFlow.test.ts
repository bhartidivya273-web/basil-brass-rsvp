import { describe, it, expect, beforeEach } from "vitest";
import { handleUpload, MSG_FLOW, type UploadDeps } from "@/lib/uploadFlow";
import type { Store, StoredGuest, OutgoingLog } from "@/lib/store";
import type { EventInfo, GuestRow } from "@/lib/parseWorkbook";
import type { Mailer, OutgoingEmail } from "@/lib/types";
import { EVENT_HEADERS, GUEST_HEADERS, eventWith, goodWorkbook } from "./helpers/makeWorkbook";

const NOW = new Date("2026-12-01T09:30:00Z");

class FakeStore implements Store {
  runs: { event: EventInfo; guests: GuestRow[]; t0: Date }[] = [];
  sent: { guestPk: number; at: Date; log: OutgoingLog }[] = [];
  logs: OutgoingLog[] = [];
  failCreate = false;
  async createRun(event: EventInfo, guests: GuestRow[], t0: Date) {
    if (this.failCreate) throw new Error("db down");
    this.runs.push({ event, guests, t0 });
    const stored: StoredGuest[] = guests.map((g, i) => ({ ...g, pk: 100 + i }));
    return { eventPk: this.runs.length, guests: stored };
  }
  async recordInviteSent(guestPk: number, at: Date, log: OutgoingLog) {
    this.sent.push({ guestPk, at, log });
  }
  async logOutgoing(log: OutgoingLog) {
    this.logs.push(log);
  }
}

class FakeMailer implements Mailer {
  sent: OutgoingEmail[] = [];
  failFor = new Set<string>();
  async send(m: OutgoingEmail) {
    if (this.failFor.has(m.to)) throw new Error("550 rejected");
    this.sent.push(m);
    return { messageId: `<m${this.sent.length}@test>` };
  }
}

let store: FakeStore;
let mailer: FakeMailer;
let deps: UploadDeps;
beforeEach(() => {
  store = new FakeStore();
  mailer = new FakeMailer();
  deps = { store, mailer, now: () => NOW, budgetMs: 40_000, concurrency: 3 };
});

describe("handleUpload: valid file", () => {
  it("saves the run, starts the clock now, and invites every guest exactly once", async () => {
    const r = await handleUpload(goodWorkbook(), deps);
    expect(r).toMatchObject({ ok: true, errors: [], event_id: "EV-01", guests: 3, emails_sent: 3 });
    expect(store.runs).toHaveLength(1);
    expect(store.runs[0].t0).toEqual(NOW);
    expect(mailer.sent.map((m) => m.to).sort()).toEqual(
      ["arjun.mehta@example.com", "neha.joshi@example.com", "priya.rao@example.com"].sort(),
    );
    for (const m of mailer.sent) {
      expect(m.subject).toBe("[EV-01] You're invited: Annual Client Dinner. Will you join us?");
      // window 45 min after 09:30 UTC = 10:15 UTC = 3:45 pm IST
      expect(m.text).toContain("Please reply by 3:45 pm IST on Tue 1 Dec 2026.");
    }
    expect(store.sent.map((s) => s.guestPk).sort()).toEqual([100, 101, 102]);
    expect(store.sent[0].log).toMatchObject({ kind: "INVITATION", messageId: expect.stringMatching(/^<m\d@test>$/) });
  });

  it("never emails the host or anyone outside the list on a good upload", async () => {
    await handleUpload(goodWorkbook(), deps);
    expect(mailer.sent.some((m) => m.to === "host@example.com")).toBe(false);
  });

  it("keeps going when one address is rejected; that guest stays pending and is reported", async () => {
    mailer.failFor.add("arjun.mehta@example.com");
    const r = await handleUpload(goodWorkbook(), deps);
    expect(r.ok).toBe(true);
    expect(r.emails_sent).toBe(2);
    expect(store.sent.map((s) => s.guestPk)).not.toContain(101);
    expect(r.warnings).toContain(MSG_FLOW.queued(1));
  });

  it("stops sending when the time budget runs out and reports the rest as queued", async () => {
    const r = await handleUpload(goodWorkbook(), { ...deps, budgetMs: 0 });
    expect(r.ok).toBe(true);
    expect(r.emails_sent).toBe(0);
    expect(mailer.sent).toEqual([]);
    expect(r.warnings).toContain(MSG_FLOW.queued(3));
  });

  it("passes the parser's warnings through", async () => {
    const r = await handleUpload(goodWorkbook({ event: eventWith("rsvp_window_minutes", 180) }), deps);
    expect(r.warnings).toContain("This window is longer than the 2-hour target.");
  });
});

describe("handleUpload: failures before sending", () => {
  it("database down: nothing sent, clear error", async () => {
    store.failCreate = true;
    const r = await handleUpload(goodWorkbook(), deps);
    expect(r).toMatchObject({ ok: false, emails_sent: 0, errors: [MSG_FLOW.saveFailed] });
    expect(mailer.sent).toEqual([]);
  });

  it("email or database not configured: nothing saved, nothing sent", async () => {
    for (const d of [{ ...deps, mailer: null }, { ...deps, store: null }]) {
      const r = await handleUpload(goodWorkbook(), d);
      expect(r).toMatchObject({ ok: false, emails_sent: 0, errors: [MSG_FLOW.notConfigured] });
    }
    expect(store.runs).toEqual([]);
    expect(mailer.sent).toEqual([]);
  });
});

describe("handleUpload: bad file", () => {
  it("emails the host the full problem list, and nobody else", async () => {
    const guests = [GUEST_HEADERS, ["G001", "A", "", "No"], ["G002", "B", "b@example.com", "No"]];
    const r = await handleUpload(goodWorkbook({ guests }), deps);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual(["Guest G001 (A) has no email."]);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].to).toBe("host@example.com");
    expect(mailer.sent[0].subject).toBe("[EV-01] Upload problem: no emails were sent to guests");
    expect(mailer.sent[0].text).toContain("- Guest G001 (A) has no email.");
    expect(r.warnings).toContain(MSG_FLOW.hostTold("host@example.com"));
    expect(store.runs).toEqual([]);
    expect(store.logs[0]).toMatchObject({ kind: "UPLOAD_PROBLEM", to: "host@example.com" });
  });

  it("uses [EVENT] when the event ID is unreadable", async () => {
    const event = [EVENT_HEADERS, ["", "Dinner", 60, "host@example.com", 15, 45]];
    await handleUpload(goodWorkbook({ event }), deps);
    expect(mailer.sent[0].subject).toBe("[EVENT] Upload problem: no emails were sent to guests");
  });

  it("sends nothing when there is no usable host email", async () => {
    const r = await handleUpload(goodWorkbook({ event: eventWith("host_email", "") }), deps);
    expect(r.ok).toBe(false);
    expect(mailer.sent).toEqual([]);
  });

  it("an unreadable file emails nobody", async () => {
    const r = await handleUpload(new TextEncoder().encode("nope"), deps);
    expect(r.ok).toBe(false);
    expect(mailer.sent).toEqual([]);
  });

  it("still answers cleanly if the host email fails to send", async () => {
    mailer.failFor.add("host@example.com");
    const r = await handleUpload(goodWorkbook({ guests: [GUEST_HEADERS] }), deps);
    expect(r.ok).toBe(false);
    expect(r.warnings).toContain(MSG_FLOW.hostNotTold);
  });

  it("still reports the problems when email is not configured", async () => {
    const r = await handleUpload(goodWorkbook({ guests: [GUEST_HEADERS] }), { ...deps, mailer: null, store: null });
    expect(r).toMatchObject({ ok: false, errors: ["The guest list has no guests."] });
  });
});
