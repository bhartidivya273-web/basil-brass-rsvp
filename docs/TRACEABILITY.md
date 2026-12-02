# Requirement traceability

Source of truth: the original case brief (`Term 2 AI Mid term - Basil & Brass Events/…pdf`) as captured in `BUILD_SPEC.md`. Each row names where the rule is implemented and the test that pins it. "Verified" means a passing automated test; nothing here is claimed from the live system unless stated.

| Requirement | Implementation | Verified by |
|---|---|---|
| One Excel workbook per event; original 2-sheet template works unchanged | `lib/parseWorkbook.ts` | `tests/parseWorkbook.test.ts`, `tests/parseEnhanced.test.ts` (original unchanged), `tests/preview.test.ts` |
| Whole file validated before anything is sent; bad file: clear errors, zero guest emails, host told | `lib/parseWorkbook.ts`, `lib/uploadFlow.ts` | `tests/uploadFlow.test.ts`; QA harness D-* (14 bad files, 0 emails) |
| One invitation per guest, subject starts `[EV-xx]` | `lib/templates.ts`, `lib/uploadFlow.ts` | `tests/templates.test.ts`, `tests/uploadFlow.test.ts` |
| Reminders: configured gap, max 2, never after close, never after a reply | `lib/close.ts` (`reminderDue`), `lib/tickFlow.ts`, `lib/sandbox.ts` | `tests/tickFlow.test.ts`, `tests/sandbox.test.ts` |
| Unclear reply: exactly one clarification, then DECLINED | `lib/decide.ts` | `tests/decide.test.ts`, `tests/sandbox.test.ts` |
| Declined and opt-out guests are never emailed again; opt-out detected in code before AI | `lib/decide.ts`, `lib/optOut.ts` | `tests/decide.test.ts`, `tests/replyParsing.test.ts` |
| Late replies (after the window) ignored, logged | `lib/decide.ts` | `tests/decide.test.ts`, `tests/sandbox.test.ts` |
| Seats: VIP parties first, then reply time; whole parties; plus-ones count; never over capacity; later smaller party can still fit | `lib/allocate.ts`, `lib/close.ts` | `tests/closeLogic.test.ts`, `tests/sandbox.test.ts` |
| Waitlist email says "waitlist" | `lib/templates.ts` | `tests/templates.test.ts` |
| Silent VIP: separate `ESCALATION [Gxxx]` email, not counted | `lib/tickFlow.ts`, `lib/close.ts` | `tests/tickFlow.test.ts`, `tests/sandbox.test.ts` |
| Final headcount: exact lines in file order, total, dietary counts with zeros, once | `lib/headcount.ts` | `tests/closeLogic.test.ts`, `tests/sandbox.test.ts` (exact lines) |
| Guests and host only; never the caterer | no caterer code path anywhere | QA harness; `tests/sandbox.test.ts` (no "caterer") |
| AI interprets; code decides | `lib/gemini.ts` → `lib/interpretation.ts` → `lib/decide.ts` | `tests/gemini.test.ts`, `tests/replyParsing.test.ts` |
| Required subject prefix `[EV-xx]` on every email | `lib/templates.ts` `subjectTag` | `tests/templates.test.ts` |

## 2.0 additions

| Requirement | Implementation | Verified by |
|---|---|---|
| Enhanced workbook (Tables, Seats, Venue_Layout, Demo_Replies, extras) optional, header-based | `lib/parseWorkbook.ts`, `lib/venue.ts` | `tests/parseEnhanced.test.ts` (50 tests) |
| Optional-sheet problems never block invitations; explained by sheet, row, field, fix | `venueIssues` in the parser, shown on the Review step | `tests/parseEnhanced.test.ts`, QA harness R-review |
| Capacity is never silently altered | parser | `tests/parseEnhanced.test.ts` |
| Single source of truth for metrics (requested seats uncapped, excess demand, allocated, vacant) | `lib/metrics.ts` | `tests/metrics.test.ts`, `tests/liveView.test.ts` |
| Layer 1 attendance, Layer 2 placement; never splits a party; exception shown, attendance unchanged | `lib/seating.ts` | `tests/seating.test.ts` (29), `tests/sandboxSeating.test.ts` |
| Preview before launch; explicit Launch; duplicate-launch guard | `app/api/upload` (`?mode=validate`), `CreateEvent.tsx` | `tests/preview.test.ts`, QA harness R-review |
| Venue and event extras persisted; guests' table preferences | `lib/neonStore.ts` | `tests/sqlStore.test.ts` |
| Sample mode isolated, simulated clock, same rules, no email | `lib/sandbox.ts`, `lib/sampleScenario.ts` | `tests/sandbox.test.ts` (12) |
| Expected scenario: 14 requested, 12 allocated, 1 waitlisted party of 2, 1 silent VIP | derived, not hard-coded | `tests/sandbox.test.ts` |
| Dietary per person; "none stated" never shown as "no requirement" | `lib/dietaryReport.ts` | `tests/dietaryReport.test.ts` |
| Reconciliation checks computed, not asserted; "verified" only when all pass | `lib/metrics.ts` `reconcile`, `Final.tsx` | `tests/metrics.test.ts` |
| Contrast of every text/background token pair | `app/globals.css` | `tests/contrast.test.ts` |

## Known limits (not verified)

- The supplied `BasilBrass_Enhanced_Input.xlsx` in Downloads could not be read (macOS permission). The parser follows the schema in the brief; a fixture built from that schema is tested. Copy the real file into the project and run it through the Review step to confirm.
- Live mode (database, Gmail, Gemini) is unchanged and was not exercised against the real services in this pass; the new persistence is tested on in-memory Postgres.
- Reply and email text are not shown in live mode (the workspace is public); sandbox mode shows them.
- "Sent" means the mail server accepted the message. Delivery to the inbox is not confirmed and is never claimed.
