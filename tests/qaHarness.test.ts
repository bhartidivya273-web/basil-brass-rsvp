import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
// The harness is plain JavaScript that talks only HTTP. These tests check the harness itself,
// against a small fake server, so a harness that "always passes" cannot go unnoticed.
// @ts-expect-error no type declarations for the .mjs harness
import { runSuite, sameOutcomes, summarise, toMarkdown } from "../qa/harness.mjs";
// @ts-expect-error no type declarations for the .mjs cases
import { buildCases } from "../qa/cases.mjs";

type Result = { id: string; status: string; severity: string; detail: string };

/** What a correct app answers for each broken workbook. */
const ERRORS: Record<string, string[]> = {
  "not-xlsx": ["This file isn't a readable .xlsx. Upload the Basil & Brass template."],
  "empty-file": ["This file isn't a readable .xlsx. Upload the Basil & Brass template."],
  "missing-guests-sheet": ["Sheet 'Guests' is missing."],
  "missing-event-sheet": ["Sheet 'Event' is missing."],
  "missing-column": ["Sheet 'Event' has no 'host_email' column."],
  "empty-guest-list": ["The guest list has no guests."],
  "guest-email": ["Guest G001 (Neha Joshi) has no email.", "Guest G002 (Arjun Mehta) has a malformed email."],
  "no-host-email": ["The event has no host email, so there is no one to report to."],
  capacity: ["Venue capacity must be a positive whole number."],
  timers: ["Reminder gap must be a positive number of minutes.", "RSVP window must be a positive number of minutes."],
  duplicates: ["G001 appears twice."],
  "missing-id-or-name": ["Row 5 has no guest ID.", "Guest G007 has no name."],
  "two-event-rows": ["Event sheet must have exactly one row."],
  "vip-value": ["Guest G001 has an invalid vip value."],
};

type Behaviour = {
  /** Make the app send guest emails after a bad file (a kill criterion). */
  emailsAfterBadFile?: boolean;
  /** Make every upload crash with a 500. */
  crash?: boolean;
  status?: unknown;
};

const GOOD_STATUS = {
  ok: true,
  config: { database: false, gmail: false, gemini: false, cron_secret: false },
  event: null,
  lines: [],
  summary: null,
  guests: [],
};

let server: Server;
let base = "";
const behaviour: Behaviour = {};

beforeAll(async () => {
  server = createServer((req, res) => {
    const full = req.url ?? "/";
    const url = full.split("?")[0];
    const validate = full.includes("mode=validate");
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url === "/") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end('<html><body><form><input type="file" name="file"></form></body></html>');
    }
    if (url === "/api/health") return json(200, { ok: true });
    if (url === "/template.xlsx") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      return res.end("PK\u0003\u0004 template");
    }
    if (url === "/api/status") return json(200, behaviour.status ?? GOOD_STATUS);
    if (url === "/api/control") return json(200, { ok: true, event: null, guests: [], messages: [], timeline: [], attention: [] });
    if (url === "/api/tick") return json(200, { ran: false, skipped: "no settings" });
    if (url === "/api/upload" && validate) {
      const id = String(req.headers["x-qa-case"] ?? "");
      req.resume();
      return req.on("end", () => {
        if (behaviour.crash) return json(500, { error: "boom" });
        if (id === "R-plain") return json(200, { ok: true, errors: [], venue: null, guests: [1, 2, 3], venue_issues: [] });
        if (id === "R-enhanced") return json(200, { ok: true, errors: [], guests: [1, 2, 3], venue: { tables: [1, 2], seats: new Array(12).fill(0), elements: [1, 2, 3] }, venue_issues: [] });
        if (id === "R-venue-issue") return json(200, { ok: true, errors: [], guests: [1], venue: null, venue_issues: [{ sheet: "Seats", row: 5, field: "seat_number", problem: "Duplicate seat number", fix: "Give each seat a unique number" }] });
        return json(200, { ok: false, errors: ["This file isn't a readable .xlsx."], guests: [], venue: null });
      });
    }
    if (url === "/api/upload") {
      if (req.method === "GET") return json(405, { ok: false, errors: ["Use POST."] });
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        if (behaviour.crash) return json(500, { error: "boom" });
        const id = String(req.headers["x-qa-case"] ?? "");
        const key = id.replace(/^D-/, "");
        if (ERRORS[key]) return json(200, { ok: false, errors: ERRORS[key], warnings: [], event_id: null, guests: 0, emails_sent: behaviour.emailsAfterBadFile ? 3 : 0 });
        if (id === "B-valid-no-mail") return json(200, { ok: false, errors: ["Email sending isn't set up yet, so nothing was saved and no emails were sent."], warnings: [], event_id: null, guests: 0, emails_sent: 0 });
        const total = Buffer.concat(chunks).length;
        // No file, or a raw body that is not a workbook
        return json(200, { ok: false, errors: [total < 200 ? "No file received." : "This file isn't a readable .xlsx."], warnings: [], event_id: null, guests: 0, emails_sent: 0 });
      });
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

const run = async (overrides = {}): Promise<Result[]> => runSuite(buildCases({ overrides }), { base, config: GOOD_STATUS.config, timeoutMs: 5000 });
const reset = () => {
  delete behaviour.emailsAfterBadFile;
  delete behaviour.crash;
  delete behaviour.status;
};

describe("QA harness", () => {
  it("passes a correct app, with nothing failed", async () => {
    reset();
    const results = await run();
    const failed = results.filter((r) => r.status === "FAIL");
    expect(failed, JSON.stringify(failed)).toEqual([]);
    expect(summarise(results).verdict).toBe("PASS");
    expect(results.filter((r) => r.status === "PASS").length).toBeGreaterThan(40);
  });

  it("detects a deliberately wrong expected output", async () => {
    reset();
    const results = await run({ "D-capacity": { expect: [/this text is not what the app says/] } });
    const bad = results.find((r) => r.id === "D-capacity: refuses the file with the right message");
    expect(bad?.status).toBe("FAIL");
    expect(bad?.severity).toBe("HIGH");
    expect(summarise(results).verdict).toBe("FAIL");
    // and only that one check fails
    expect(results.filter((r) => r.status === "FAIL")).toHaveLength(1);
  });

  it("flags guest emails after an invalid file as a CRITICAL kill criterion", async () => {
    reset();
    behaviour.emailsAfterBadFile = true;
    const results = await run();
    const s = summarise(results);
    expect(s.killCriteriaTripped.length).toBeGreaterThan(10);
    expect(s.killCriteriaTripped.every((id: string) => /sends no guest emails/.test(id))).toBe(true);
    expect(toMarkdown({ base, startedAt: "t", mode: "m", runs: 1, summary: s, results })).toContain("KILL CRITERIA TRIPPED");
  });

  it("flags a 5xx as CRITICAL", async () => {
    reset();
    behaviour.crash = true;
    const results = await run();
    const crashed = results.filter((r) => r.status === "FAIL" && /never a 5xx/.test(r.id));
    expect(crashed.length).toBeGreaterThan(10);
    expect(crashed.every((r) => r.severity === "CRITICAL")).toBe(true);
  });

  it("catches the invariants: seats over capacity, a non-attending guest holding seats, a bad line", async () => {
    reset();
    behaviour.status = {
      ...GOOD_STATUS,
      event: { event_id: "EV-01", name: "Dinner", status: "CLOSED", capacity: 5, final_sent: true, window_closes_at: "x" },
      lines: ["G001 | ATTENDING | 4", "G002 | ATTENDING | 3", "G003 | DECLINED | 2", "garbage"],
      summary: { seats: 7, dietary: [{ term: "none", count: 9 }] },
      guests: [
        { guest_id: "G001", status: "ATTENDING", seats: 4 },
        { guest_id: "G002", status: "ATTENDING", seats: 3 },
        { guest_id: "G003", status: "DECLINED", seats: 2 },
        { guest_id: "G004", status: "INVITED", seats: 0 },
      ],
    };
    const failed = (await run()).filter((r) => r.status === "FAIL").map((r) => r.id);
    expect(failed).toEqual(
      expect.arrayContaining([
        "I-invariants: seats given out never exceed capacity",
        "I-invariants: only attending guests hold seats",
        "I-invariants: every guest line has the exact format",
        "I-invariants: a closed event leaves nobody undecided",
        "I-invariants: dietary counts never exceed the seats",
      ]),
    );
  });

  it("catches an exposed email address and a secret value in the public data", async () => {
    reset();
    behaviour.status = { ...GOOD_STATUS, config: { database: "postgres://secret", gmail: false }, guests: [{ guest_id: "G001", status: "INVITED", seats: 0, email: "a@b.com" }] };
    const failed = (await run()).filter((r) => r.status === "FAIL");
    expect(failed.map((r) => r.id)).toEqual(
      expect.arrayContaining(["P-status: settings are reported as true/false only, never values", "P-status: contains no email addresses", "P-status: guests carry no email or message fields"]),
    );
    expect(failed.filter((r) => r.severity === "CRITICAL").length).toBeGreaterThanOrEqual(2);
  });

  it("gives the same outcomes on repeated runs, and notices when they differ", async () => {
    reset();
    const a = await run();
    const b = await run();
    expect(sameOutcomes(a, b)).toBe(true);
    behaviour.emailsAfterBadFile = true;
    const c = await run();
    expect(sameOutcomes(a, c)).toBe(false);
  });

  it("reports a test that throws as a failure, never a pass", async () => {
    const results = await runSuite([{ id: "X-boom", title: "boom", category: "x", severity: "HIGH", run: async () => { throw new Error("kaboom"); } }], { base });
    expect(results).toHaveLength(1);
    expect(results[0].status).toBe("FAIL");
    expect(results[0].detail).toContain("kaboom");
  });

  it("never counts a skipped check as a pass", async () => {
    reset();
    const results = await runSuite(buildCases(), { base, config: { ...GOOD_STATUS.config, gmail: true }, timeoutMs: 5000 });
    const s = summarise(results);
    expect(s.skipped).toBeGreaterThan(10);
    expect(results.filter((r: Result) => r.status === "SKIP").every((r: Result) => r.detail.length > 0)).toBe(true);
  });
});
