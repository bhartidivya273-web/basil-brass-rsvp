# Basil & Brass RSVP

The host uploads one Excel guest list. The system emails every guest, reads their replies, sends reminders and one clarifying email where needed, and at window close emails the host one reliable **Final headcount** with a dietary summary. It talks to guests and the host only. It never contacts the caterer.

- **Live URL:** https://basil-brass-rsvp-pearl.vercel.app
- **Repo:** https://github.com/bhartidivya273-web/basil-brass-rsvp (Vercel auto-deploys from `main`)
- **Spec:** [BUILD_SPEC.md](BUILD_SPEC.md) · **Decisions:** [DECISIONS.md](DECISIONS.md)

## How it works

1. **Upload** (`/` or `POST /api/upload`): the whole file is validated first. A bad file gets every problem listed on screen and emailed to the host (when a host email can be read); guests get nothing. A good file is saved and every guest is invited (`[EV-xx] You're invited: …`).
2. **Every 2 minutes** cron-job.org calls `/api/tick`, which: retries any queued invitation; reads new replies from the Gmail inbox; has Gemini label each reply (accept / decline / unsubscribe / unclear, plus-ones, diets); applies the rules in code (one clarifying email at most, opt-outs and decliners never emailed again); sends reminders (2 at most, never after close).
3. **At window close** it seats guests (VIP parties first, then by reply time, whole parties only, never over capacity), emails the host one `ESCALATION [Gxxx]` per silent VIP, then the **Final headcount**, then confirmation or waitlist emails to guests who accepted.

The AI never writes an email or decides a status. Every email comes from `lib/templates.ts`; every rule is a pure, tested function (`lib/parseWorkbook.ts`, `lib/decide.ts`, `lib/allocate.ts`, `lib/close.ts`, `lib/headcount.ts`).

## Status (2026-12-01)

- Live and verified: upload and validation, invitations, reply reading with Gemini, clarification, opt-out, reminders, close, VIP escalation, Final headcount, cron every 2 minutes.
- 251 automated tests (`npm test`), including the exact Final headcount format and every validation error.
- Demo script: [DEMO_SCRIPT.md](DEMO_SCRIPT.md). Decisions and assumptions: [DECISIONS.md](DECISIONS.md).

Do **not** upload the files in `fixtures/` or `public/template.xlsx` to the live site unless you want real emails sent to the `example.com` addresses inside them.

## Run locally

Needs Node.js 20 or later.

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # unit tests (Vitest)
npm run build    # production build
```

## Test files

`node scripts/make-fixtures.mjs` writes `fixtures/`: one good 5-guest file, one valid file with a long-window warning, and one bad file per validation rule (missing sheet, missing column, empty guest list, bad or missing emails, no host email, bad capacity, bad timers, duplicates, missing ID or name, two event rows, bad VIP value, not an .xlsx, empty file). Try one against the live site:

```bash
curl -s -F "file=@fixtures/bad-no-host-email.xlsx" https://basil-brass-rsvp-pearl.vercel.app/api/upload
```

A bad file always returns HTTP 200 with `"ok": false` and the full list of problems, and nothing is sent to guests.

## Environment variables

Set these in Vercel (Project → Settings → Environment Variables) and in a local `.env.local`, which is never committed. `.env.example` lists the names only.

| Name | What it is |
|---|---|
| `GMAIL_USER` | The sending Google account's address |
| `GOOGLE_CLIENT_ID` | OAuth client ID (Google Cloud, Internal app) |
| `GOOGLE_CLIENT_SECRET` | OAuth client secret |
| `GOOGLE_REFRESH_TOKEN` | Refresh token for the sending account (scopes: `gmail.send`, `gmail.readonly`) |
| `DATABASE_URL` | Neon Postgres connection string. Set automatically when Neon is connected in Vercel → Storage |
| `GEMINI_API_KEY` | Gemini API key for reading guest replies |
| `CRON_SECRET` | Shared secret that cron-job.org sends to `/api/tick` |
| `GEMINI_MODEL` | Optional. Gemini model name; default `gemini-flash-latest` |

## Routes

| Route | Purpose |
|---|---|
| `/` | Upload page (static) |
| `/api/health` | `{ "ok": true }` |
| `/api/upload` | POST multipart field `file` (.xlsx). Always JSON, never a 500 |
| `/api/status` | Current event, one line per guest (`G001 \| ATTENDING \| 2`), and which settings are present (true/false only) |
| `/api/tick` | One loop run: retry queued invitations, read replies, apply the rules. Header `x-cron-secret` from cron-job.org; without it, at most once per 30 s |
| `/template.xlsx` | The input template |
