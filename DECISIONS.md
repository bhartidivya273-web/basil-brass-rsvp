# Decisions log

Every assumption and every answer to an open question, with date. Never delete old entries.

## 2026-12-01

- **Template column names confirmed.** The real template (`BasilBrass_Input_Template.xlsx`) uses sheets `Guests` and `Event`. Guest columns: `guest_id`, `name`, `email`, `vip`. Event columns: `event_id`, `event_name`, `venue_capacity`, `host_email`, `reminder_gap_minutes`, `rsvp_window_minutes`. BUILD_SPEC section 4 updated. The parser also accepts the spec's earlier guessed names (`is_vip`, `reminder_after_min`, `window_close_min`) as aliases; this is harmless and lowers risk.
- **Brief checked against the spec.** The brief PDF agrees with BUILD_SPEC on every rule. Subjects in the brief are "Final headcount" and "ESCALATION [G004]", and it says every email subject starts with the event ID. We keep the default: prefix on all emails.
- **Close early: no.** The window always runs to `t0 + rsvp_window_minutes`, even if every guest has replied (spec section 8, safer default).
- **Blank `vip` cell = not a VIP.** (Claude's call; any unrecognised value is a validation error.)
- **Live URL and repo (Step 1).** Production URL: `https://basil-brass-rsvp-pearl.vercel.app` (Vercel picked the `-pearl` suffix because `basil-brass-rsvp.vercel.app` was taken). Public repo: `https://github.com/bhartidivya273-web/basil-brass-rsvp`. Vercel is Git-connected and auto-deploys from `main`; Vercel Authentication is disabled. Submit these two links.
- **Node.js and TypeScript versions.** Local Node is v26.14.0 LTS, installed in `~/.local/node`. TypeScript is pinned to 5.x, because Next.js's build-time type check is not confirmed to work with TypeScript 7.
- **Repo author.** Commits use Divya's GitHub noreply address, so her school email is not public.
- **Large invite lists (proposed, pending Divya's approval).** Upload sends invitations within a time budget of about 40 seconds. Any guest not yet emailed is marked pending and gets the invitation on the next tick. The upload response reports how many were sent and how many are queued. This keeps `/api/upload` inside Vercel's function time limit for a 120-guest list. `t0` is when the first invitation goes out.
