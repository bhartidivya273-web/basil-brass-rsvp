# Step 5: Clock and Close Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** The tick sends reminders (2 at most per guest), closes each event at `window_closes_at`, seats guests (VIP parties first, then by reply time, whole parties only, never over capacity), and sends the VIP escalations, the host's **Final headcount**, and the guests' confirmation or waitlist emails, each exactly once. cron-job.org calls the tick every 2 minutes.

**Architecture:** Pure functions in `lib/allocate.ts` (`allocate`), `lib/close.ts` (`reminderDue`, `computeClose`) and `lib/headcount.ts` (`buildFinalHeadcount`, `countDietary`), with all email text in `lib/templates.ts`. `runTick` gains three phases after reading replies: reminders → close → close-out emails. Closing is one atomic SQL statement (RUNNING → CLOSED plus every guest's final status and seats). Close-out emails are driven by per-row flags (`escalated`, `close_email_sent`, `final_sent`), set only after a send succeeds, so a failed send is retried on the next tick and nothing is sent twice.

**Spec:** `BUILD_SPEC.md` sections 6, 7, 8, 9, 10, 14 (subjects), 15 (tone); `DECISIONS.md`.

## Global Constraints

- Subjects: `[EV-01] Reminder: are you joining us at <event name>?`, `[EV-01] You're confirmed for <event name>`, `[EV-01] You're on the waitlist for <event name>`, `[EV-01] Final headcount`, `[EV-01] ESCALATION [G004]`.
- Final headcount body: guest lines in file order as `ID | STATUS | SEATS`, then a blank line, `Total headcount (including plus-ones): N`, a blank line, `Dietary requirements:`, and one `term: count` line for every vocabulary term in vocabulary order, zeros included. Nothing else.
- Seats: ATTENDING = 1 + plus-ones; everything else 0. The total is the sum of ATTENDING seats and is never above capacity (asserted).
- Dietary counts cover every seat of ATTENDING guests only; a seat with no requirement counts as `none`; a seat with several requirements counts once for each.
- At close: ACCEPTED → ATTENDING or WAITLISTED; INVITED → NO_REPLY (a VIP is also escalated); CLARIFYING → DECLINED (never clarified in time); DECLINED stays.
- Reminder due: invitation sent, status INVITED, fewer than 2 reminders sent, `now - last_email_at >= reminder_gap_minutes`, and `now < window_closes_at`.
- No email ever to DECLINED or NO_REPLY guests at close, and none to a silent VIP after escalation.
- Escalations go before the Final headcount (which waits until all are sent); then confirmations and waitlist emails.
- Close waits until every reply received before close has been handled, up to a 10-minute grace period (after that it closes with what it has, so a Gemini outage can't block the headcount forever).

## Review Focus

1. **A big party arrives first and doesn't fit.** It is waitlisted whole, and a later smaller party still fits.
2. **A tick dies after the Final headcount is sent but before it's marked.** Accepted risk: possible duplicate. The lock prevents overlaps, and the flag is set right after the send.
3. **Replies still queued at close time.** Close waits for them, up to the grace period.
4. **A guest with plus-ones and no stated diet.** Every seat counts as `none`.
5. **VIP who replied "maybe" and never clarified.** DECLINED and not escalated, because they did reply.

## Tasks

- [ ] `allocate`, `computeClose`, `reminderDue`, `buildFinalHeadcount` with tests (the spec's required list: VIP ordering, whole-party waitlist then a smaller party fits, never above capacity, exact guest lines, dietary counts with zeros, max two reminders).
- [ ] Templates: reminder, confirmation, waitlist, escalation, final headcount, with exact-subject tests.
- [ ] Store: `recordReminderSent`, `closeRun` (atomic), `markEscalated`, `markFinalSent`, `markCloseEmailSent`; `activeRuns` returns everything the close needs. PGlite tests.
- [ ] `runTick` phases with fake-based tests: reminders, close, close-out ordering, retry on failure, nothing sent twice, grace period.
- [ ] `CRON_SECRET` generated into `.env.local` (git-ignored); Divya sets it in Vercel and cron-job.org (every 2 min, header `x-cron-secret`).
- [ ] Live run with 1–2 minute timers: reminder arrives, Final headcount and escalation arrive at close.
