# Step 3: Save the Event and Send Invitations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A valid upload saves the event and guests to Neon and emails every guest an invitation whose subject starts with `[EV-xx]`. A bad upload emails the host the problem list, when a valid host email can be read, and nobody else.

**Architecture:** The upload logic lives in `lib/uploadFlow.ts` as `handleUpload(bytes, deps)`, with the store, mailer and clock passed in, so it is unit-tested with fakes. `lib/store.ts` is the Neon implementation; it creates its own tables on first use. `lib/mailer.ts` is a pooled nodemailer Gmail transport. `lib/templates.ts` holds every email's exact text, as pure functions. The route only builds the real dependencies and calls `handleUpload`.

**Tech Stack:** `@neondatabase/serverless` (HTTP queries), `nodemailer` (Gmail SMTP with an app password), Vitest.

**Spec:** `BUILD_SPEC.md` sections 5, 6.1, 8, 9.3, 11, 14 (subjects), 15 (tone); `DECISIONS.md`.

## Global Constraints

- Invitation subject: `[EV-01] You're invited: <event name>. Will you join us?`. Host problem subject: `[EV-01] Upload problem: no emails were sent to guests`, or `[EVENT] ...` when no event ID is readable.
- Plain text only, no links, no mention of a caterer, VIP status or other guests.
- A guest's invitation counts as sent only if nodemailer resolved. Failed or unsent invitations stay pending (`invite_sent_at` null) for the tick (Step 4) to retry.
- `t0` is when sending starts; `window_closes_at = t0 + rsvp_window_minutes`. The invitation states the reply-by time in IST.
- Upload sends for at most ~40 s (`maxDuration` 60) with 3 parallel sends; the rest stay queued.
- Missing `GMAIL_USER`, `GMAIL_APP_PASSWORD` or `DATABASE_URL`: a valid file gets `ok:false` and "Email sending isn't set up yet", nothing is saved or sent. Never a 500.
- Re-uploading the same event ID marks the earlier run `REPLACED`, which never emails again, and starts fresh (graders re-upload the template repeatedly).

## Review Focus

1. **Gmail rejects one address mid-list.** The rest still go out; that guest stays pending and is reported.
2. **The database is down at upload.** `ok:false`, no guest email.
3. **The same file is uploaded twice.** The second run replaces the first; nothing is double-sent to the old run's guests.
4. **A bad file with a valid host email.** Exactly one email, to the host only.
5. **An event name with quotes or unusual characters.** The subject is still exact.

## Tasks

- [ ] **Templates:** `lib/templates.ts`: `invitationEmail(event, guest, replyBy: Date)`, `uploadProblemEmail(eventId: string|null, errors: string[])`, `formatIst(d: Date): string`. Tests in `tests/templates.test.ts` check exact subjects, the three numbered questions, the IST reply-by time, and that no caterer or VIP wording appears.
- [ ] **Flow:** `lib/uploadFlow.ts`: `handleUpload(bytes, deps): Promise<UploadResult>` with `deps = { store: Store | null, mailer: Mailer | null, now: () => Date, budgetMs: number, concurrency: number }`. Tests in `tests/uploadFlow.test.ts` use fakes for every Review Focus item, plus the happy path and the not-configured case.
- [ ] **Store + mailer:** `lib/store.ts` (`Store` interface + `neonStore(url)`, `ensureSchema`), `lib/mailer.ts` (`Mailer` interface + `gmailMailer(user, pass)`), and `lib/deps.ts` that reads env vars and returns null where a setting is missing.
- [ ] **Route:** `app/api/upload/route.ts` calls `handleUpload` and sets `maxDuration = 60`. Existing route tests still pass.
- [ ] **Live check:** after Divya's settings are in Vercel, upload a 2-guest file addressed to her own inboxes, confirm both invitations arrive with the right subject, and check a bad file emails only the host.
