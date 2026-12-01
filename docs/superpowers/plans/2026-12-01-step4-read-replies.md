# Step 4: Read Replies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** `/api/tick` reads guests' replies from the Gmail inbox, understands them (code first, then Gemini), and applies the spec's rules through one pure `decide()`. Unclear replies get exactly one clarifying email; opt-outs and decliners are never emailed again. It also retries queued invitations.

**Architecture:** `lib/tickFlow.ts` holds `runTick(deps)`, with the store, inbox, mailer, interpreter and clock passed in and tested with fakes. Pure helpers: `replyText` (strip quoted history), `optOut` (stop words, checked before Gemini), `dietary` (fixed vocabulary), `interpretation` (validate Gemini output), `decide`, `matchReplyToGuest`. I/O: `googleAuth` (shared token cache), `gmailRead` (list, metadata, full message), `gemini` (generateContent with a JSON schema), and new store methods (lock, active events, record reply plus guest update in one statement).

**Spec:** `BUILD_SPEC.md` sections 6, 8, 10, 11; `DECISIONS.md`.

## Global Constraints

- Gemini returns only a label and numbers; code clamps and validates; templates are code-owned.
- Opt-out phrases are detected in code **before** Gemini: unsubscribe, stop emailing/contacting/messaging, don't email/contact, leave me alone, remove me, opt out, or a reply that is just "stop". "I'll stop by" is not an opt-out.
- A message is processed once: every Gmail id we have seen is stored (`IN`, `IGNORED`, `LATE`), and our own outgoing ids are stored as `OUT`. Every email we send carries the header `X-Basil-Brass: 1`, and such messages are skipped.
- Gemini down or bad JSON: the message is left unprocessed and retried next tick. Never a crash, never marked handled.
- A clarification is sent **before** the state change is saved. If the send fails, nothing is saved and the reply is retried.
- At most 10 replies are interpreted per tick. One tick at a time (lock row with a 55 s lease).
- Replies received at or after `window_closes_at` are logged as `LATE` and change nothing.
- Bounces (`mailer-daemon`, `postmaster`) and senders in no running guest list are logged `IGNORED` with no body stored.
- `/api/tick`: with the correct `x-cron-secret` it always runs. Without it (the page's "Check replies now" button) it runs at most once every 30 s.

## Decisions taken here (logged in DECISIONS.md)

- Gemini returns `guest_dietary` and `plus_one_dietary` (one list per plus-one) instead of one flat list, so every seat can be counted as the spec's section 10 requires.
- An opt-out from an ACCEPTED guest before close is still honoured: DECLINED, never emailed again. Other replies from ACCEPTED or DECLINED guests are ignored.
- Reply time for seat ordering is Gmail's received time (`internalDate`), not the time the tick happened to process it.

## Review Focus

1. **Our own invitation landing in the sender's inbox** (in testing the sender is also a guest). It must never be read as a reply.
2. **A reply with the whole quoted invitation below it.** Only the new text goes to Gemini.
3. **"Maybe", then still unclear.** Exactly one clarification, then DECLINED.
4. **Gemini returns junk or times out.** The message is retried and nothing changes.
5. **The same message is seen on two ticks.** Processed once.

## Tasks

- [ ] Pure helpers with tests: `replyText`, `optOut`, `dietary`, `interpretation`, `decide`, `match`.
- [ ] `googleAuth` shared by `gmailApi` (send) and `gmailRead` (read), with tests against a fake fetch.
- [ ] `gemini` interpreter with tests (request shape, JSON parsing, failure throws).
- [ ] Store methods with PGlite tests: `tryLock`/`unlock`, `activeRuns`, `knownMessageIds`, `recordIgnored`, `applyReply`, `pendingInvites`.
- [ ] `runTick` with fake-based tests covering every Review Focus item and every status transition.
- [ ] `/api/tick` route, "Check replies now" button and status board on the page.
- [ ] Deploy; Divya replies from her personal Gmail; confirm the status changes and a clarification arrives for "maybe".
