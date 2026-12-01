# Basil & Brass RSVP System: Build Spec for Claude Code

> Read this whole file before writing any code. Follow the decisions and build order exactly. Ask Divya (the owner of this project) before changing any rule marked **LOCKED**, and before any step that needs an account, a secret or a paid service.

---

## 0. How to work with Divya

- Divya is a student building this for a graded mid-term. She is the decision-maker. You build; she approves.
- Work in the **build order in section 12**. Finish, deploy and verify each step before starting the next. Every step must end **deployed and working on the live URL**, so a missed deadline still leaves marks.
- Never invent facts about the brief, the template or the grading script. If something is unknown, check section 13 (open questions), pick the safest default, record it in `DECISIONS.md`, and tell Divya.
- Never commit secrets. `.env*` stays in `.gitignore`; only `.env.example` (names only) is committed.
- After each step, give Divya a 3-line summary: what works, how to test it, what you need next.

---

## 1. The case (from the brief)

Basil & Brass is an events agency in Pune. About 15 client dinners and offsites a month, 40 to 120 guests each. Today an executive emails the guest list, chases non-repliers and keeps a spreadsheet tally. Guests reply in free text ("will bring my wife", "maybe, let me check"). The final headcount is wrong for about 1 event in 3, and each time the caterer over-orders, costing Rs 40,000 to 60,000.

**Goal:** the host uploads one Excel guest list and gets back a reliable final headcount and dietary summary, with nobody chasing a single guest.

**Outcome sentence:** After this system runs, the host of an event gets one reliable final headcount and dietary summary within 2 hours of upload, with every guest settled as ATTENDING, DECLINED, WAITLISTED or NO_REPLY, and without anyone on the team chasing guests.

**Hard rule from the brief:** the system talks to **guests and the host only. It NEVER contacts the caterer.** (The owner wishes it would; the brief forbids it. Do not add any caterer email, field or code path.)

---

## 2. What the grader checks (this shapes everything)

A script, not a person, scores 70 of 100 marks (A to D). It can only see (1) what our public URL returns and (2) what lands in inboxes it controls.

| Criterion | Marks | What the script observes | What we guarantee |
|---|---|---|---|
| A. Link opens | 10 | HTTP 200 on live URL, page renders, no login | Public Vercel production URL, no auth, no crash on load |
| B. Case tests pass | 20 | Uploads its own .xlsx; run finishes without breaking | Accept the exact template; never return a 500 |
| C. Output as expected | 15 | Emails to its guest and host inboxes | Exact subjects, exact guest lines, correct headcount and dietary counts |
| D. Exceptions as expected | 15 | Bad files and odd replies | Clear error, nothing sent to guests, app keeps running |
| E. Demo video | 20 | Human-watched | One clean end-to-end run (Divya records, own voice) |
| F. GitHub repo | 10 | Public link opens | Public repo, full code, no secrets |
| G. Vercel deployment | 10 | Same code as repo | Git-connected auto-deploy from `main` |

Any wrong, private or login-walled link scores 0. UI polish earns nothing from the script; it only helps the demo video.

---

## 3. Tech stack (LOCKED, same as the Glowleaf reference build)

| Part | Choice | Why |
|---|---|---|
| App + hosting | Next.js (App Router, TypeScript) on Vercel Hobby | Required for G; static page keeps A safe |
| Excel parsing | `xlsx` (SheetJS) | Reads both sheets in a few lines |
| Sending email | Gmail API with OAuth (school Google account, Internal OAuth app), plain `fetch`, no SMTP (was Gmail app password + `nodemailer`; changed by Divya 2026-12-01) | Sends to any address with no owned domain; no app password; a Workspace admin turning off SMTP or IMAP cannot break it |
| Reading replies | Same account through the Gmail API (`gmail.readonly`), polled by the tick; replaces IMAP (`imapflow`) | No webhooks or domain setup |
| State | Neon Postgres, created from Vercel Storage (was Supabase; switched 2026-12-01, approved by Divya) | Ticks are stateless; state must persist. Neon wakes itself on the next request, so it never stays paused like a free Supabase project |
| Reply understanding | Gemini Flash, JSON output only | Guests write freely; regex alone misses replies |
| Clock | cron-job.org calls `/api/tick` every 2 minutes | Vercel Hobby cron runs once a day only |

**The AI never writes an email, decides a status or decides a seat.** Gemini returns a label and numbers. Code picks the template and applies every rule.

**Cut on purpose (do not build):** login, dashboards beyond the single status board, multi-event history, roster editing in the app, custom domain, webhooks, any caterer integration.

---

## 4. Inputs: the roster (Excel)

One `.xlsx` per event. Two sheets.

> **Confirmed against `BasilBrass_Input_Template.xlsx` (2026-12-01).** Sheet and column names below are the template's exact names. Parse header names case-insensitively and trim spaces. Elsewhere in this spec, `reminder_after_min` means `reminder_gap_minutes`, `window_close_min` means `rsvp_window_minutes` and `is_vip` means `vip`. The parser also accepts those old names as aliases.

**Sheet 1: `Guests`** (template sample row: `G001 | Neha Joshi | neha.joshi@example.com | Yes`)

| Column | Meaning |
|---|---|
| `guest_id` | e.g. G001 |
| `name` | Guest name |
| `email` | Guest email (the only way to reach them) |
| `vip` | Whether the guest is a VIP (accept yes/no/true/false/1/0/Y/N, any case; blank = no) |

**Sheet 2: `Event`**, exactly one data row (template sample: `EV-01 | Annual Client Dinner | 60 | host@example.com | 15 | 45`)

| Column | Meaning |
|---|---|
| `event_id` | e.g. EV-01 |
| `event_name` | Display name |
| `venue_capacity` | Max seats; guests plus plus-ones together (number cell) |
| `host_email` | Where to report |
| `reminder_gap_minutes` | Minutes to wait before each reminder (number cell) |
| `rsvp_window_minutes` | Minutes after the first email when the RSVP window closes (number cell) |

Lenient where it is safe: trim spaces, ignore header case and extra columns, skip fully blank rows, accept numbers like `1,000`. Strict where it matters: anything that changes who gets emailed or how many seats exist.

---

## 5. Validation (criterion D)

Validate the **whole file before anything is saved or sent.** One problem anywhere means:

1. Zero emails to guests.
2. The full list of problems shown on screen, in plain language.
3. The same list emailed to the host, **if** a valid `host_email` can be read. Subject: `[EV-01] Upload problem: no emails were sent to guests` (use the event ID if readable, else `[EVENT]`).
4. The page and API return a clear JSON error with HTTP 200 or 400, **never a 500**.

| Problem | Message shown (examples) |
|---|---|
| Not an .xlsx, empty or unreadable | "This file isn't a readable .xlsx. Upload the Basil & Brass template." |
| A sheet is missing | "Sheet 'Guests' is missing." |
| Required column missing | "Sheet 'Event' has no 'host_email' column." |
| Empty guest list | "The guest list has no guests." |
| Guest with no or malformed email | "Guest G002 (Name) has no email." |
| Event has no host email | "The event has no host email, so there is no one to report to." |
| Capacity blank, non-numeric or not a positive integer | "Venue capacity must be a positive whole number." |
| Reminder gap or window blank/non-numeric/not positive | "Window must be a positive number of minutes." |
| Duplicate guest ID or duplicate email | "G001 appears twice." |
| Missing guest ID or name | "Row 5 has no guest ID." |
| Event sheet has zero rows, or more than one row | "Event sheet must have exactly one row." |

If there is no usable host email, there is no one to email: show the error on screen and in the API response only.

**Warning, not error:** if `window_close_min` > 120, follow the file (LOCKED decision) but show a visible warning: "This window is longer than the 2-hour target."

Also guard: if `reminder_after_min` x 3 would pass `window_close_min`, still follow the file but never send a reminder after the window closes.

---

## 6. Guest communication rules (LOCKED, from the brief)

1. **First email** to every guest, once, at upload time. It asks three things: are you coming, are you bringing anyone (how many), any dietary requirements (for you and for anyone you bring).
2. **Reminders:** a guest who has not replied gets a reminder after `reminder_after_min` minutes since our last email to them. **Maximum 2 reminders in total.** Never send a reminder after the window has closed.
3. **Clarifying email:** a reply that is "maybe" or otherwise unclear gets **exactly one** clarifying email. If the guest is still unclear after that, they are **DECLINED** and get no more emails.
4. **Declined = silence forever.** A guest who declined is never emailed again.
5. **Opt-out = silence forever.** A guest who asks to be left alone / stop emailing is marked **DECLINED** (LOCKED decision) and never emailed again. Detect stop words in code (stop, unsubscribe, don't email, leave me alone, remove me) **before** calling Gemini.
6. **Replies to a guest who is already final are ignored.** A late message cannot reopen a decision (exception: see section 8 on late replies after window close).
7. **No reply by window close:** a normal guest becomes `NO_REPLY`. A **VIP** with no reply is escalated (section 9).
8. Replies are matched to guests by the `[EV-01]` tag in the subject, falling back to the sender's email address. A reply from an address in no event is ignored. Ignore bounces (`mailer-daemon`, `postmaster`).

### Reply interpretation (Gemini returns ONLY this JSON)

```json
{
  "intent": "accept | decline | unsubscribe | unclear",
  "plus_ones": 0,
  "dietary": ["vegetarian", "jain"]
}
```

- `plus_ones`: number of extra people the guest brings (0 if none stated; "my wife" = 1; "we'll be four" = 3). If the number is ambiguous, set `intent: "unclear"`.
- `dietary`: a list of requirements covering the guest and any plus-ones, normalised to a fixed vocabulary (see section 10). Empty list = none stated.
- If Gemini is down or returns bad JSON: leave the message unread and retry on the next tick. Never crash, never mark the message handled.
- Validate Gemini output in code: clamp `plus_ones` to an integer >= 0, drop unknown intents to `unclear`.

### Guest status machine

Each guest is always in exactly one state:

```
INVITED -> (accept)  -> ACCEPTED   (waiting for window close allocation)
        -> (decline) -> DECLINED   (final)
        -> (unsubscribe) -> DECLINED (final, silent)
        -> (unclear, 1st) -> CLARIFYING -> (accept|decline|unsubscribe) as above
                                        -> (unclear, 2nd) -> DECLINED (final)
        -> (no reply, <2 reminders) -> reminder sent, stays INVITED
        -> (window closes, no reply) -> NO_REPLY (VIPs also escalated)
At window close, ACCEPTED -> ATTENDING or WAITLISTED
```

Final statuses printed in the headcount: `ATTENDING`, `DECLINED`, `WAITLISTED`, `NO_REPLY`.

---

## 7. Seat allocation (LOCKED)

Anyone a guest brings takes a seat. Capacity applies to guests plus plus-ones together. **Allocation runs once, at window close**, not live.

Algorithm (put it in one pure, unit-tested function `allocate(guests, capacity)`):

1. Take all `ACCEPTED` guests. Each party size = 1 + `plus_ones`.
2. Order: **VIP parties first** (among VIPs, by reply time), **then non-VIP parties by reply time** (earliest reply first). "Reply time" = the time of the guest's accepting reply.
3. Walk down the list keeping a running total of seats used. If the whole party fits in the remaining seats, mark `ATTENDING` with seats = party size.
4. If the party **does not fit, WAITLIST the whole party** (never split a party, never drop the plus-one silently), then **keep going down the list**: a later, smaller party may still take the remaining seats.
5. Total headcount must never exceed capacity. Add an assertion and a unit test for this.

Then send:
- Each ATTENDING guest: a short confirmation email (LOCKED decision: yes).
- Each WAITLISTED guest: an email that **clearly says they are on the waitlist** and that they are not currently holding a seat. Use the exact word "waitlist".
- No email to DECLINED or NO_REPLY guests.

---

## 8. Timing

- Upload time `t0` = the time the first emails go out.
- Reminder due when `now - last_email_sent_at >= reminder_after_min` and fewer than 2 reminders sent and the guest has not replied and the window is open.
- Window closes at `t0 + window_close_min`.
- All timings are read from the file (they can be 1 to 2 minutes in test files). The 2-hour target is the owner's expectation; follow the file and warn if over 120 minutes.
- **Close early:** if every guest is already in a final state (ACCEPTED, DECLINED, or CLARIFYING resolved) before the window closes, it is allowed to close early only if no guest is still INVITED/CLARIFYING. If unsure, wait for the window (safer). Record the choice in `DECISIONS.md`.
- **Replies after the window closes** are ignored for the headcount (the Final headcount is sent once and is final). Log them in the messages table.

---

## 9. Host emails (criterion C: exact strings)

**Every email subject starts with the event ID in brackets, for example `[EV-01]`.** (The brief says "every email". The two host emails below keep the brief's exact wording after the prefix. Open question for faculty is listed in section 13; default is prefix on all.)

### 9.1 Final headcount: one email, once, at window close

- To: `host_email`
- Subject: `[EV-01] Final headcount`
- Body: plain text, in this exact structure, nothing else before the guest lines:

```
G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | WAITLISTED | 0
G004 | NO_REPLY | 0

Total headcount (including plus-ones): 2

Dietary requirements:
vegetarian: 1
vegan: 0
...
```

Rules:
- One line per guest, **in file order**, format `ID | STATUS | SEATS` with single spaces around the pipes.
- `SEATS` = 1 + plus-ones for ATTENDING; `0` for everything else.
- Total headcount = sum of ATTENDING seats. Must be <= capacity.
- Dietary counts: **count every seat** (guest + plus-ones) of ATTENDING guests only, by requirement. Seats with no stated requirement count as `none`. Use the fixed vocabulary in section 10, and list every category with its count (including zeros, so the format is predictable).
- Sent exactly once per event. Guard against double-send (state flag, atomic update).

### 9.2 VIP escalation: separate email per silent VIP, straight away

- To: `host_email`
- Subject: `[EV-01] ESCALATION [G004]`
- Sent **as soon as the window closes** for each VIP with no reply (non-reply is only known at close). It must go **before or alongside** the Final headcount, not after a delay.
- Body: who the VIP is (ID, name, email), that they never replied, that they are **not counted in the headcount**, and that it is the host's call whether to hold a seat.
- The VIP's line in the Final headcount is `G004 | NO_REPLY | 0`.
- Do not email the VIP again after escalation.
- A VIP who replied "unclear" twice is DECLINED, not escalated.

### 9.3 Upload problem email: see section 5.

---

## 10. Dietary vocabulary

Normalise whatever guests write into a fixed list so counts are consistent. Starting list (confirm against the faculty answer in section 13 if one arrives):

`none`, `vegetarian`, `vegan`, `jain`, `gluten-free`, `dairy-free`, `nut-allergy`, `halal`, `no-beef`, `no-pork`, `eggless`, `other`

- "veg", "pure veg" -> `vegetarian`. "Jain" -> `jain`. "no nuts", "peanut allergy" -> `nut-allergy`.
- Anything that does not map -> `other`, and keep the original text in the database so the host can still read it (optionally append an "Other (as written):" section below the counts).
- A guest can have several requirements; count each requirement. A seat with no requirement counts as `none`.
- If a guest states a diet but not for plus-ones, apply it to the guest only; plus-ones count as `none` unless the guest says "all of us" / "both of us" (then apply to every seat in the party).

---

## 11. Architecture

One Next.js app on Vercel, one Gmail account, one Neon Postgres database (via Vercel), one external pinger.

```
Upload path:  Host -> POST /api/upload (.xlsx) -> parse + validate whole file
              -> save event + guests -> send invitations (Gmail API) -> JSON result
Loop (every 2 min): cron-job.org -> GET /api/tick (secret header)
              -> lock -> read new replies (Gmail API) -> Gemini labels -> decide()
              -> send reminders / clarifications -> if window closed:
                 allocate(), confirmations, waitlist, escalations, Final headcount -> unlock
```

### Pages and routes

| Route | Purpose |
|---|---|
| `/` | **Static** page: heading, one line on what it does, file input `name="file"` accepting `.xlsx`, Upload button, link to download the template. No server call on load. |
| `/api/health` | Returns `{ "ok": true }`. Touches nothing else. |
| `/api/upload` | POST, multipart form field `file` (also accept raw binary). Returns JSON `{ ok, errors[], warnings[], event_id, guests, emails_sent }`. Never a 500. |
| `/api/tick` | GET or POST, protected by `x-cron-secret` header. Processes at most 10 replies per run. |
| `/api/status` | GET, returns current event status for the status board. |
| `/template.xlsx` | Downloadable template in `public/`. |

The page also shows, below the upload, a **status board** that prints each guest exactly as the Final headcount will (`G001 | ATTENDING | 2`), plus a "Check replies now" button that calls `/api/tick`.

### Database tables (minimum, Neon Postgres; created by the app itself with `CREATE TABLE IF NOT EXISTS`)

- `events`: id, event_id (text, unique), name, capacity, host_email, reminder_after_min, window_close_min, t0, window_closes_at, status (`RUNNING` | `CLOSED`), final_sent (bool), created_at.
- `guests`: id, event_id, guest_id, name, email, is_vip, status, plus_ones, dietary (jsonb), dietary_raw (text), seats, reminders_sent, clarifications_sent, last_email_at, replied_at, escalated (bool), position (file order).
- `messages`: id, event_id, guest_id (nullable), direction (`IN`|`OUT`), message_id, subject, body, kind, created_at. Used for audit, de-duplication and the "already processed" check.
- `tick_lock`: single row used as a lock so two ticks never overlap.

One active event at a time is enough. If a second file is uploaded with a new event ID, that is a new event; keep the old rows.

### Safety and robustness rules

- **Every email must be sent from code-owned templates.** The model never writes email text and never decides a status.
- **Never mark an email as sent unless the send succeeded.** On failure, leave it pending and retry next tick.
- **Idempotent:** a message is processed once (track the Gmail message ID / Message-ID). A tick that re-runs must not double-send.
- **Overlap lock:** if a tick is already running, the next one exits immediately.
- **Never email:** DECLINED guests, opt-outs, guests after a bad file, anyone outside the uploaded list, or any caterer.
- **Never 500:** wrap every route in try/catch and return a JSON error.
- Plain-text emails only, no links, low volume, to avoid Gmail spam filtering.
- Every tick reads the database. Neon suspends when idle but wakes on the next query by itself. Still check it the day before submission.
- Process max 10 replies per tick to stay inside the Vercel function limit.
- Rate-limit sends (small delay between emails) to stay within Gmail limits.
- Secrets only in environment variables. `.env.example` lists names only:

```
GMAIL_USER=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REFRESH_TOKEN=
DATABASE_URL=
GEMINI_API_KEY=
CRON_SECRET=
```

### Core pure functions (unit-test these without email)

- `parseWorkbook(buffer) -> { event, guests, errors, warnings }`
- `decide(guest, label, now) -> { nextStatus, emailToSend | null }`: every rule in section 6
- `allocate(guests, capacity) -> { attending[], waitlisted[], total }`: section 7
- `buildFinalHeadcount(event, guests) -> { subject, body }`: section 9.1 exact format
- `normaliseDietary(list) -> list`: section 10
- `matchReplyToGuest(subject, fromEmail, guests)`

Use Vitest. Required tests: every status transition, one-clarification-only, max-two-reminders, opt-out silence, VIP ordering, whole-party waitlisting then smaller party fits, headcount never above capacity, exact format of every guest line, dietary counts including zeros, all validation errors.

---

## 12. Build order (one step at a time, each deployed)

**Step 1: A, F, G (today).** Static upload page live on a public Vercel URL, public GitHub repo, Git-connected Vercel.
- `npx create-next-app@latest basil-brass-rsvp` (TypeScript, App Router, no Tailwind needed).
- `/` static page as in section 11. `/api/health`. `/template.xlsx` placeholder. `.env.example`. `.gitignore` includes `.env*`.
- Push to a public GitHub repo. Import in Vercel (Git-connected, auto-deploy from `main`).
- Vercel > Project > Settings > Deployment Protection: set **Vercel Authentication to Disabled**.
- Submit the clean production domain `https://<project>.vercel.app`, never a hashed deployment URL.
- Verify: incognito visit, and `curl -sI https://<project>.vercel.app` returns `HTTP/2 200` with no redirect to a login page. Zero red errors in the browser console.
- **Done means:** repo, Vercel project and live URL all point at the same commit.

**Step 2: D, then B.** Parse and validate the .xlsx; show errors on the page; `POST /api/upload` returns JSON. No email yet. Build the template file and one bad copy per row in the validation table. Unit tests for parser and validation.

**Step 3: Send invitations.** Gmail API sending, database rows saved, every subject starts with `[EV-xx]`. Host-error email on bad file (only when a valid host email exists).

**Step 4: Read replies.** `/api/tick` reads the inbox through the Gmail API, Gemini labels, `decide()` applies the rules. Unit tests for all rules.

**Step 5: Clock and close.** Set up cron-job.org (every 2 minutes). Reminders (max 2), clarification (max 1), window close, `allocate()`, confirmations, waitlist emails, VIP escalations, Final headcount.

**Step 6: Rehearse as the grader.** Run test guests from your own inboxes covering: yes, yes with plus-one, no, maybe then still unclear, silence, VIP silence, opt-out ("stop emailing me"), over-capacity with VIP priority, a big party that does not fit while a smaller one does, plus every bad file. Test short timers (1 to 2 minutes). Verify no caterer email exists anywhere.

**Step 7: E.** Divya records the demo from the rehearsal with short timers, in her own voice. Help her script it (separate file if asked).

Account setup needed from Divya (guide her step by step when you reach each one): the **school Google account** with an Internal OAuth client and a refresh token (no new Gmail, no app password), a **Neon database** (Vercel → Storage → Neon), a **Gemini API key**, a **GitHub account**, a **Vercel account**, a **cron-job.org account**.

---

## 13. Open questions (default in bold; log the final answer in `DECISIONS.md`)

These are with the faculty. Build with the default, keep it easy to change.

1. Does the grading script upload through the page or call an API? **Support both: `<form>` upload at `/`, and `POST /api/upload` with form field `file`.**
2. Do test guests reply by real email to the sending address, and how fast? **Assume yes, within a few minutes; poll every 2 minutes.**
3. Host subjects prefixed or exactly as printed? **Prefix both: `[EV-01] Final headcount`, `[EV-01] ESCALATION [G004]`.** (Brief says "every email" starts with the event ID.)
4. Status for unclear-after-clarification and opt-out? **DECLINED (LOCKED by Divya).**
5. Dietary count line format? **`requirement: count`, one per line, including zeros.**
6. Does a VIP's plus-one also get priority? **Yes: the party (VIP + plus-ones) is allocated as one unit.**
7. Is "straight away" for a silent VIP satisfied at window close? **Yes, send at close, together with the Final headcount.**
8. Guest lines in file order? **Yes.**
9. What timer values do test files use? **Unknown: handle 1-minute to multi-hour values.**
10. Missing host email: error on screen and in the API response only. **Yes.**

---

## 14. Decisions already made by Divya (LOCKED)

| # | Question | Decision |
|---|---|---|
| 1 | Rubric | Same A to G rubric as the Glowleaf reference |
| 2 | Stack | Next.js + Vercel, Gmail, Neon Postgres via Vercel (was Supabase; changed by Divya 2026-12-01), Gemini, cron-job.org |
| 3 | Who builds | Claude builds; asks Divya for approval where needed |
| 4 | Still unclear after one clarifying email | DECLINED, no more emails |
| 5 | Guest asks to be left alone | DECLINED, no more emails |
| 6 | Party needs more seats than remain | Waitlist the whole party; keep going so a later smaller party can take the seats |
| 7 | When seats are allocated | At window close: VIP parties first, then others by reply time |
| 8 | Dietary counting | Every seat counted; "none" if not stated; no cap on plus-ones (capacity still applies) |
| 9 | Window longer than 120 min | Follow the file; show a warning |
| 10 | ATTENDING guests | Get a short confirmation email at window close |
| 11 | Subject lines | Guest emails: `[EV-01]` prefix plus friendly text. Host emails: prefix plus the brief's exact wording (pending Divya's final approval) |

### Subject lines

| Email | To | Subject |
|---|---|---|
| Invitation | Guest | `[EV-01] You're invited: <event name>. Will you join us?` |
| Reminder (max 2) | Guest | `[EV-01] Reminder: are you joining us at <event name>?` |
| Clarification (max 1) | Guest | `[EV-01] Quick check: are you coming to <event name>?` |
| Confirmation | Guest | `[EV-01] You're confirmed for <event name>` |
| Waitlist | Guest | `[EV-01] You're on the waitlist for <event name>` |
| Final headcount | Host | `[EV-01] Final headcount` |
| VIP escalation | Host | `[EV-01] ESCALATION [G004]` |
| File problem | Host | `[EV-01] Upload problem: no emails were sent to guests` |

Reply emails should keep the same subject thread (`Re: [EV-01] ...`) so the `[EV-01]` tag is always matchable.

---

## 15. Email tone (guest-facing)

Professional, warm, short, plain text. No jargon, no exaggerated promises. Each email ends with a clear next step.

- **Invitation:** names the event, asks the three questions in a simple numbered list, says they can just reply in their own words, states the reply-by time (window close).
- **Reminder:** one short nudge, restates the three questions, mentions the reply-by time.
- **Clarification:** "Thanks for your note. We weren't sure if you're coming. Could you reply with a simple yes or no?" Says this is the last check.
- **Confirmation:** confirms seats (guest plus number of plus-ones) and dietary notes we recorded.
- **Waitlist:** says clearly "You are on the waitlist for <event>. We do not currently have a seat for you" and that we will tell you if that changes. Do **not** promise a seat. (If a waitlist-promotion feature is not built, do not say we will move you up; say we will contact you only if a seat becomes available and the host decides.)
- Never mention internal rules, VIP status, other guests or any caterer.

---

## 16. Definition of done (acceptance checklist)

- [x] Public Vercel production URL returns 200, no login, no console errors (A, G)
- [x] Public GitHub repo, full code, no secrets, same commit as Vercel (F, G)
- [x] Uploading the exact template never produces a 500 (B)
- [x] Every bad-file case: clear message on screen, host emailed when possible, zero guest emails (D)
- [x] All guest emails start with `[EV-xx]`; host emails exactly as in section 9 (C)
- [x] Final headcount: one email, guest lines in file order, correct total, dietary counts with zeros (C)
- [x] Total headcount never exceeds capacity; VIPs seated first; waitlist emails say "waitlist" (C)
- [x] Silent VIP: separate `ESCALATION [Gxxx]` email; VIP not counted (C)
- [x] Max 2 reminders, max 1 clarification; decliners and opt-outs never emailed again (D)
- [x] No caterer email, field or code path anywhere in the repo
- [x] Unit tests pass for all pure functions in section 11
- [ ] Full rehearsal run with real inboxes completed and recorded for the demo (E) — partly done live (reminders, opt-out, clarification, close, escalation, Final headcount); the full 9-guest run and the recording are Divya's

---

## 17. Files to maintain

- `README.md`: what it is, how to run, env var names, how to test.
- `DECISIONS.md`: every assumption and every answer to the open questions, with date. Never delete old entries.
- `.env.example`: variable names only.
- `tests/`: Vitest unit tests.
