# Step 2: Parse and Validate the Guest List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** `POST /api/upload` reads the .xlsx, validates the whole file and returns every problem in plain language. A bad file never produces a 500 and never sends anything. No email yet.

**Architecture:** One pure function, `parseWorkbook(buf)` in `lib/parseWorkbook.ts`, built on SheetJS. The upload route calls it and maps the result to the existing `UploadResult` JSON. Tests build workbooks in memory with a helper. A script writes one real .xlsx per error case to `fixtures/` for manual and grader-style rehearsal.

**Tech Stack:** SheetJS `xlsx` 0.20.3 (from cdn.sheetjs.com; npm's 0.18.5 has CVE-2023-30533), Vitest.

**Spec:** `BUILD_SPEC.md` sections 4 and 5, plus `DECISIONS.md`.

## Global Constraints

- Sheets: `Guests` (`guest_id`, `name`, `email`, `vip`) and `Event` (`event_id`, `event_name`, `venue_capacity`, `host_email`, `reminder_gap_minutes`, `rsvp_window_minutes`). Sheet and header names are matched case-insensitively and trimmed; spaces and hyphens in headers count as `_`. Aliases accepted: `is_vip`, `reminder_after_min`, `window_close_min`.
- Lenient: extra columns, fully blank rows, `1,000`-style numbers, number cells or text cells. Strict: anything that changes who is emailed or how many seats exist.
- Collect **all** errors before returning. Bad file: `ok:false`, HTTP 400, zero emails.
- Warning (not error) when `rsvp_window_minutes > 120`: "This window is longer than the 2-hour target."
- Never a 500. Every route stays wrapped in try/catch.

## Review Focus

1. **A text, CSV or .xls file renamed to .xlsx.** SheetJS happily parses CSV text, so the file must be a zip (`PK`) before it is parsed. Expected: the "isn't a readable .xlsx" error.
2. **Headers with different case or stray spaces** (`Guest_ID `, `Email`). Expected: accepted.
3. **Number cells vs text cells** (`60` vs `"60"` vs `"1,000"` vs `"60 seats"`). Expected: the first three are accepted, `"60 seats"` is an error.
4. **Guest IDs typed as numbers** (`1`). Expected: accepted as `"1"`.
5. **The same email in different case** (`A@x.com` and `a@x.com`). Expected: a duplicate error.

## Tasks

### Task 1: `parseWorkbook` with tests

**Files:** create `lib/parseWorkbook.ts`, `tests/helpers/makeWorkbook.ts`, `tests/parseWorkbook.test.ts`

**Interfaces (produced):**
```ts
type EventInfo = { event_id: string; event_name: string; venue_capacity: number; host_email: string;
  reminder_gap_minutes: number; rsvp_window_minutes: number };
type GuestRow = { guest_id: string; name: string; email: string; vip: boolean; position: number };
type ParseResult = { ok: boolean; event: EventInfo | null; guests: GuestRow[]; errors: string[]; warnings: string[];
  reportTo: { event_id: string | null; host_email: string | null } };
function parseWorkbook(buf: ArrayBuffer | Uint8Array): ParseResult;
```
`event` and `guests` are filled only when `ok`. `reportTo` carries whatever event ID and valid host email could be read even from a bad file. Step 3 uses it for the host "Upload problem" email.

- [ ] Write tests: the template parses to the exact sample values, plus one test per validation row in spec section 5 (exact messages), plus the Review Focus cases, plus "collects several errors at once".
- [ ] Run them and watch them fail. Implement. Run them and watch them pass.

### Task 2: Upload route and page

- [ ] `app/api/upload/route.ts`: accept multipart field `file` **or** a raw binary body, call `parseWorkbook`. Valid file: HTTP 200, `ok:true`, `event_id`, `guests` count, `emails_sent:0` and a note "Sending invitations is not switched on yet". Bad file: HTTP 400 with all errors.
- [ ] Extend `tests/routes.test.ts` with a valid template returning 200 `ok:true` and a bad file returning 400 with errors.
- [ ] The page shows the result list (it already renders `errors` and `warnings`).

### Task 3: Fixtures, browser check, deploy

- [ ] `scripts/make-fixtures.ts` (run with `node scripts/make-fixtures.ts`) writes `fixtures/good-template.xlsx` and one `fixtures/bad-*.xlsx` per validation row.
- [ ] Upload a good file and two bad files in the browser pane and check the messages.
- [ ] Commit, push, wait for the Vercel deploy, then `curl -F file=@fixtures/...` against the live URL.
