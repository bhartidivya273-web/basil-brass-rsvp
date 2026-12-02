# QA harness

A black-box tester for the live app. It talks to the app only over public HTTP, builds its own test
workbooks, and imports none of the app's code, so it can't share a bug with the thing it tests.

Every check is binary (pass or fail) and has a severity: **CRITICAL** (a kill criterion), **HIGH**
(serious) or **LOW** (non-blocking). The run exits with code 1 if anything CRITICAL or HIGH fails.

## Run it

```bash
npm run qa -- --base http://localhost:3000 --repeat 2
```

Reports are written to `qa/reports/report.md` and `qa/reports/report.json` (git-ignored).
`--repeat 2` runs the whole suite twice and checks the outcomes are identical.

## Safe by default

Before it starts, the harness reads `/api/status` to see whether the app has email settings.

- **No email settings** (start the app with the mail and database variables blank): everything runs,
  nothing can be sent.
- **Email settings present** (e.g. the live site): tests that could send a real email are
  **skipped**, with the reason shown, and never counted as passes. Read-only tests still run.
- `--allow-side-effects` lifts that. The lifecycle test also needs
  `--live-guest <your address> --live-host <your address>`. It sends real email and replaces any
  running `EV-QA` event.

## What it checks

- **Availability:** page opens with no login, health check, template download.
- **Validation:** 14 broken workbooks, one per rule in BUILD_SPEC section 5. Each must give a handled
  status (never a 5xx), the right message, and **zero guest emails** (CRITICAL).
- **Contract:** wrong method, no file, raw binary body, a valid file when email is not set up.
- **Privacy:** the public data has no email addresses, no secret values, no message text.
- **Invariants** on any saved event: seats never exceed capacity, only attending guests hold seats,
  exact guest-line format and file order, a closed event leaves nobody undecided, headcount and
  dietary counts reconcile.

## What it does not check

Reply interpretation (AI judgment) and the reminder, clarification and close timing need real inbox
replies and real waiting. They are not simulated here, and the report says so rather than
pretending. The unit tests in `tests/` cover those rules with a controllable clock.

## Testing the harness

`tests/qaHarness.test.ts` runs the harness against a small fake server. It proves the harness passes
a correct app, fails a deliberately wrong expected output, flags guest emails after a bad file and a
5xx as CRITICAL, catches broken invariants and leaked data, treats a throwing test as a failure,
never counts a skip as a pass, and gives the same outcomes on repeated runs.
