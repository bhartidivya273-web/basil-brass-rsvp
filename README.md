# Basil & Brass RSVP

The host uploads one Excel guest list. The system emails every guest, reads their replies, sends reminders and one clarifying email where needed, and at window close emails the host one reliable **Final headcount** with a dietary summary. It talks to guests and the host only. It never contacts the caterer.

- **Live URL:** https://basil-brass-rsvp-pearl.vercel.app
- **Repo:** https://github.com/bhartidivya273-web/basil-brass-rsvp (Vercel auto-deploys from `main`)
- **Spec:** [BUILD_SPEC.md](BUILD_SPEC.md) · **Decisions:** [DECISIONS.md](DECISIONS.md)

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

## Routes

| Route | Purpose |
|---|---|
| `/` | Upload page (static) |
| `/api/health` | `{ "ok": true }` |
| `/api/upload` | POST multipart field `file` (.xlsx). Always JSON, never a 500 |
| `/template.xlsx` | The input template |
