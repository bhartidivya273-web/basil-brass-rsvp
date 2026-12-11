import { BAD, enhancedWorkbook, validWorkbook } from "./workbooks.mjs";
import { check, http, skip, upload } from "./harness.mjs";

/**
 * What each broken workbook must produce. Each `expect` is a pattern the error list must
 * contain; they come from BUILD_SPEC section 5, not from the app's source.
 */
export const UPLOAD_EXPECTATIONS = {
  "not-xlsx": { title: "A CSV renamed .xlsx is refused", expect: [/isn't a readable \.xlsx/i] },
  "empty-file": { title: "An empty file is refused", expect: [/isn't a readable \.xlsx/i] },
  "missing-guests-sheet": { title: "Missing Guests sheet", expect: [/Sheet 'Guests' is missing/i] },
  "missing-event-sheet": { title: "Missing Event sheet", expect: [/Sheet 'Event' is missing/i] },
  "missing-column": { title: "Missing required column (host_email)", expect: [/host_email/i] },
  "empty-guest-list": { title: "Empty guest list", expect: [/no guests/i] },
  "guest-email": { title: "Guests with no or malformed email", expect: [/G001/, /G002/, /email/i] },
  "no-host-email": { title: "Missing host email", expect: [/no host email/i] },
  "capacity": { title: "Capacity that is not a number", expect: [/capacity must be a positive whole number/i] },
  "timers": { title: "Blank reminder gap and non-numeric window", expect: [/reminder gap/i, /window/i] },
  "duplicates": { title: "Duplicate guest ID and duplicate email", expect: [/G001/, /twice|duplicate|more than once/i] },
  "missing-id-or-name": { title: "Guest with no ID, guest with no name", expect: [/no guest ID/i, /no name/i] },
  "two-event-rows": { title: "More than one Event row", expect: [/exactly one row/i] },
  "vip-value": { title: "Invalid VIP value", expect: [/vip/i] },
};

const HANDLED = (r) => r.status === 200 || r.status === 400;
const mailConfigured = (ctx) => ctx.config?.gmail === true;
const WHY_SKIP = "The app has email settings, so this would send a real email. Run against a server with none, or pass --allow-side-effects.";

function uploadCases(overrides = {}) {
  return Object.entries(UPLOAD_EXPECTATIONS).map(([key, base]) => {
    const spec = { ...base, ...(overrides[`D-${key}`] ?? {}) };
    return {
      id: `D-${key}`,
      title: spec.title,
      category: "validation",
      severity: "HIGH",
      async run(ctx) {
        if (mailConfigured(ctx) && !ctx.allowSideEffects) {
          return [skip("refuses the file with the right message", "HIGH", WHY_SKIP), skip("sends no guest emails", "CRITICAL", WHY_SKIP)];
        }
        const r = await upload(ctx, `D-${key}`, BAD[key]());
        const errors = Array.isArray(r.json?.errors) ? r.json.errors.join("\n") : "";
        const missing = spec.expect.filter((re) => !re.test(errors));
        return [
          check("answers with a handled status, never a 5xx", "CRITICAL", HANDLED(r), `HTTP ${r.status}${r.error ? ` (${r.error})` : ""}`),
          check(
            "refuses the file with the right message",
            "HIGH",
            r.json?.ok === false && missing.length === 0,
            r.json?.ok !== false ? `ok was ${r.json?.ok}` : `errors did not match ${missing.map(String).join(", ")}; got: ${errors.slice(0, 160)}`,
          ),
          check("sends no guest emails", "CRITICAL", r.json?.ok === false && r.json?.emails_sent === 0, `ok=${r.json?.ok}, emails_sent=${r.json?.emails_sent}`),
        ];
      },
    };
  });
}

const FINAL = new Set(["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"]);
const LINE = /^G\w+ \| (INVITED|CLARIFYING|ACCEPTED|ATTENDING|DECLINED|WAITLISTED|NO_REPLY) \| \d+$/;

export function buildCases({ overrides = {} } = {}) {
  return [
    {
      id: "A-home",
      title: "The public page opens",
      category: "availability",
      severity: "CRITICAL",
      async run(ctx) {
        const r = await http(ctx, "/");
        return [
          check("returns HTTP 200 without a login", "CRITICAL", r.status === 200, `HTTP ${r.status}${r.error ? ` (${r.error})` : ""}`),
          check("returns an HTML page", "HIGH", /text\/html/.test(r.contentType) && /<html/i.test(r.text), `content-type ${r.contentType}`),
          check("has an upload form for a file", "HIGH", /type="file"/.test(r.text) && /name="file"/.test(r.text), "no file input named 'file' in the page"),
        ];
      },
    },
    {
      id: "A-health",
      title: "Health check",
      category: "availability",
      severity: "HIGH",
      async run(ctx) {
        const r = await http(ctx, "/api/health");
        return [check("returns {ok:true}", "HIGH", r.status === 200 && r.json?.ok === true, `HTTP ${r.status}, body ${r.text.slice(0, 80)}`)];
      },
    },
    {
      id: "A-template",
      title: "The template downloads",
      category: "availability",
      severity: "HIGH",
      async run(ctx) {
        const r = await http(ctx, "/template.xlsx");
        return [check("returns a zip-based .xlsx file", "HIGH", r.status === 200 && r.text.startsWith("PK"), `HTTP ${r.status}`)];
      },
    },
    {
      id: "B-wrong-method",
      title: "GET on the upload endpoint",
      category: "contract",
      severity: "HIGH",
      async run(ctx) {
        const r = await http(ctx, "/api/upload", { headers: { accept: "application/json" } });
        return [check("is refused with 405 and JSON, not a 500", "HIGH", r.status === 405 && r.json?.ok === false, `HTTP ${r.status}`)];
      },
    },
    {
      id: "B-no-file",
      title: "Upload with no file",
      category: "contract",
      severity: "HIGH",
      async run(ctx) {
        const r = await http(ctx, "/api/upload", { method: "POST", body: new FormData() });
        return [
          check("answers with a handled status", "CRITICAL", HANDLED(r), `HTTP ${r.status}`),
          check("says no file was received", "HIGH", r.json?.ok === false && /no file/i.test((r.json?.errors ?? []).join(" ")), `body ${r.text.slice(0, 120)}`),
        ];
      },
    },
    {
      id: "B-raw-binary",
      title: "Raw binary upload (no multipart)",
      category: "contract",
      severity: "HIGH",
      async run(ctx) {
        if (mailConfigured(ctx) && !ctx.allowSideEffects) return [skip("raw body is handled, not a crash", "HIGH", WHY_SKIP)];
        const r = await http(ctx, "/api/upload", { method: "POST", body: BAD["not-xlsx"](), headers: { "content-type": "application/octet-stream" } });
        return [check("raw body is handled, not a crash", "HIGH", HANDLED(r) && r.json?.ok === false && r.json?.emails_sent === 0, `HTTP ${r.status}, body ${r.text.slice(0, 120)}`)];
      },
    },
    ...uploadCases(overrides),
    {
      id: "R-review",
      title: "The review step reads a file and saves and sends nothing",
      category: "contract",
      severity: "CRITICAL",
      async run(ctx) {
        // mode=validate never saves and never emails, so it is safe even when the app has email settings.
        const post = async (id, bytes) => {
          const form = new FormData();
          form.set("file", new Blob([bytes]), "guests.xlsx");
          return http(ctx, "/api/upload?mode=validate", { method: "POST", body: form, headers: { "x-qa-case": id } });
        };
        const plain = await post("R-plain", BAD.valid());
        const enh = await post("R-enhanced", enhancedWorkbook());
        const badVenue = await post("R-venue-issue", enhancedWorkbook({ duplicateSeat: true }));
        const broken = await post("R-broken", BAD["not-xlsx"]());
        return [
          check("a valid original workbook is ready, with no venue", "HIGH", plain.json?.ok === true && plain.json?.venue === null && plain.json?.guests?.length === 3, `body ${plain.text.slice(0, 140)}`),
          check("an enhanced workbook returns its tables, seats and layout", "HIGH", enh.json?.ok === true && enh.json?.venue?.tables?.length === 2 && enh.json?.venue?.seats?.length === 12 && enh.json?.venue?.elements?.length >= 3, `body ${enh.text.slice(0, 140)}`),
          check("a bad venue sheet is explained but does not block the event", "HIGH", badVenue.json?.ok === true && badVenue.json?.venue === null && (badVenue.json?.venue_issues ?? []).some((i) => i.sheet && i.problem && i.fix), `body ${badVenue.text.slice(0, 160)}`),
          check("a broken file is refused with a reason", "HIGH", broken.json?.ok === false && (broken.json?.errors ?? []).length > 0, `body ${broken.text.slice(0, 120)}`),
          check("the review step never reports emails sent", "CRITICAL", [plain, enh, badVenue, broken].every((r) => r.json && r.json.emails_sent === undefined), "a review response carried emails_sent"),
        ];
      },
    },
    {
      id: "B-valid-no-mail",
      title: "A valid file when email is not set up",
      category: "contract",
      severity: "HIGH",
      async run(ctx) {
        if (mailConfigured(ctx) || ctx.config?.database) {
          return [skip("valid file is refused cleanly, nothing sent", "HIGH", "Only meaningful on a server with no email or database settings.")];
        }
        const r = await upload(ctx, "B-valid-no-mail", BAD.valid());
        return [
          check("answers with a handled status, never a 5xx", "CRITICAL", HANDLED(r), `HTTP ${r.status}`),
          check("says email isn't set up and sends nothing", "HIGH", r.json?.ok === false && r.json?.emails_sent === 0 && /isn't set up/i.test((r.json?.errors ?? []).join(" ")), `body ${r.text.slice(0, 160)}`),
        ];
      },
    },
    {
      id: "C-tick-method",
      title: "The tick endpoint never crashes",
      category: "contract",
      severity: "HIGH",
      async run(ctx) {
        if (mailConfigured(ctx) && !ctx.allowSideEffects) return [skip("answers with JSON, not a 5xx", "HIGH", WHY_SKIP)];
        const r = await http(ctx, "/api/tick", { method: "POST" });
        return [check("answers with JSON, not a 5xx", "CRITICAL", r.status > 0 && r.status < 500 && r.json !== null, `HTTP ${r.status}, body ${r.text.slice(0, 100)}`)];
      },
    },
    {
      id: "P-status",
      title: "The status board data is safe to publish",
      category: "privacy",
      severity: "CRITICAL",
      async run(ctx) {
        const r = await http(ctx, "/api/status");
        const cfg = r.json?.config ?? {};
        const keys = JSON.stringify(Object.keys(r.json ?? {}).concat(...(r.json?.guests ?? []).map((g) => Object.keys(g))));
        return [
          check("answers with JSON", "HIGH", r.status === 200 && r.json?.ok === true, `HTTP ${r.status}`),
          check("settings are reported as true/false only, never values", "CRITICAL", Object.keys(cfg).length > 0 && Object.values(cfg).every((v) => typeof v === "boolean"), `config ${JSON.stringify(cfg)}`),
          check("contains no email addresses", "CRITICAL", !/@/.test(JSON.stringify({ ...r.json, config: undefined, event: r.json?.event ? { name: r.json.event.name } : null })), "found an '@' in the response"),
          check("guests carry no email or message fields", "HIGH", !/"(email|body|text|subject|from|to)"/.test(keys), `keys ${keys.slice(0, 160)}`),
        ];
      },
    },
    {
      id: "P-control",
      title: "The control-room data is safe to publish",
      category: "privacy",
      severity: "HIGH",
      async run(ctx) {
        const r = await http(ctx, "/api/control");
        const shape = r.json && typeof r.json.ok === "boolean" && Array.isArray(r.json.guests) && Array.isArray(r.json.messages) && Array.isArray(r.json.timeline) && Array.isArray(r.json.attention);
        const msgKeys = JSON.stringify((r.json?.messages ?? []).map((m) => Object.keys(m)));
        return [
          check("answers with the documented shape", "HIGH", r.status === 200 && shape, `HTTP ${r.status}, body ${r.text.slice(0, 100)}`),
          // Privacy is judged on what was returned; a missing endpoint is already failed above.
          r.status === 200
            ? check("contains no email addresses", "CRITICAL", !/@/.test(r.text), "found an '@' in the response")
            : skip("contains no email addresses", "CRITICAL", `The endpoint returned HTTP ${r.status}, so there is no data to inspect.`),
          r.status === 200
            ? check("messages carry no address fields", "HIGH", !/"(from|to|email|from_email|to_email)"/.test(msgKeys), `message keys ${msgKeys.slice(0, 120)}`)
            : skip("messages carry no address fields", "HIGH", `The endpoint returned HTTP ${r.status}, so there is no data to inspect.`),
        ];
      },
    },
    {
      id: "I-invariants",
      title: "Rules that must hold on any saved event",
      category: "invariant",
      severity: "CRITICAL",
      async run(ctx) {
        const r = await http(ctx, "/api/status");
        const ev = r.json?.event;
        const guests = r.json?.guests;
        if (!ev || !Array.isArray(guests)) return [skip("invariants", "CRITICAL", "There is no saved event to check.")];
        const attending = guests.filter((g) => g.status === "ATTENDING");
        const seats = attending.reduce((s, g) => s + g.seats, 0);
        const lines = r.json?.lines ?? [];
        const closed = ev.status === "CLOSED";
        const diets = r.json?.summary?.dietary ?? [];
        const dietCount = (t) => diets.find((d) => d.term === t)?.count ?? 0;
        return [
          check("seats given out never exceed capacity", "CRITICAL", seats <= ev.capacity, `${seats} seats for capacity ${ev.capacity}`),
          check("only attending guests hold seats", "CRITICAL", guests.every((g) => g.status === "ATTENDING" || g.seats === 0), "a guest who is not attending has seats"),
          check("every guest line has the exact format", "HIGH", lines.length === guests.length && lines.every((l) => LINE.test(l)), `bad line: ${lines.find((l) => !LINE.test(l)) ?? "line count differs"}`),
          check("lines are in file order and match the guests", "HIGH", lines.every((l, i) => l.startsWith(`${guests[i]?.guest_id} |`)), "line order differs from guest order"),
          closed
            ? check("a closed event leaves nobody undecided", "HIGH", guests.every((g) => FINAL.has(g.status)), `statuses ${[...new Set(guests.map((g) => g.status))].join(", ")}`)
            : skip("a closed event leaves nobody undecided", "HIGH", "The event is still open."),
          closed
            ? check("the headcount total equals the attending seats", "HIGH", r.json?.summary?.seats === seats, `summary ${r.json?.summary?.seats} vs ${seats}`)
            : skip("the headcount total equals the attending seats", "HIGH", "The event is still open."),
          closed
            ? check("dietary counts never exceed the seats", "HIGH", diets.every((d) => d.count <= seats) && dietCount("none") <= seats, `seats ${seats}, none ${dietCount("none")}`)
            : skip("dietary counts never exceed the seats", "HIGH", "The event is still open."),
        ];
      },
    },
    {
      id: "L-lifecycle",
      title: "Upload and launch a real test event",
      category: "lifecycle",
      severity: "HIGH",
      async run(ctx) {
        if (!ctx.allowSideEffects || !ctx.liveGuest || !ctx.liveHost) {
          return [skip("lifecycle upload", "HIGH", "Needs --allow-side-effects --live-guest <email> --live-host <email>. It sends real email and replaces any running EV-QA event.")];
        }
        const r = await upload(ctx, "L-lifecycle", validWorkbook({ guestEmail: ctx.liveGuest, hostEmail: ctx.liveHost }));
        const s = await http(ctx, "/api/status");
        return [
          check("the valid file is accepted", "CRITICAL", r.json?.ok === true && r.json?.event_id === "EV-QA", `body ${r.text.slice(0, 160)}`),
          check("invitations went out or are queued", "HIGH", (r.json?.emails_sent ?? 0) >= 1 || /not sent yet/i.test((r.json?.warnings ?? []).join(" ")), `emails_sent ${r.json?.emails_sent}`),
          check("the event is visible with both guests", "HIGH", s.json?.event?.event_id === "EV-QA" && s.json?.guests?.length === 2, `event ${s.json?.event?.event_id}, guests ${s.json?.guests?.length}`),
        ];
      },
    },
  ];
}
