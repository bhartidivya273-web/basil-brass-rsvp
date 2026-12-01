# Demo video script (about 4 minutes)

Record your screen and speak in your own words. These are prompts, not lines to read. Do one clean end-to-end run with short timers.

## Before you hit record (5 minutes)

1. Make a rehearsal file with short timers: `reminder_gap_minutes` = 2, `rsvp_window_minutes` = 6, capacity small enough that one party gets waitlisted. Use guest emails you can reply from (Gmail plus-addresses such as `you+g1@gmail.com` all arrive in one inbox).
2. Open three tabs: the live site (https://basil-brass-rsvp-pearl.vercel.app), your guest inbox, and your host inbox.
3. Keep a broken file ready, e.g. `fixtures/bad-no-host-email.xlsx` or `fixtures/bad-guest-email.xlsx`.

## Scene 1: the problem (20 s)

- "Basil & Brass runs about 15 events a month. Headcounts are wrong one time in three, and the caterer over-orders every time. This system gets the host one reliable headcount without anyone chasing guests."
- "It talks to guests and the host only. It never contacts the caterer."

## Scene 2: a bad file (30 s)

- Upload the broken file. Show the on-screen list of problems and "No emails were sent to guests."
- Switch to the host inbox: show `[EV-…] Upload problem: no emails were sent to guests`.
- "Nothing goes out to guests until the whole file is valid."

## Scene 3: the real upload (30 s)

- Upload the good file. Show "file is valid … invitations sent".
- Guest inbox: open one invitation. Point out the `[EV-…]` tag, the three numbered questions and the reply-by time.

## Scene 4: guests reply in their own words (60 s)

Reply from the guest inbox, one reply per invitation:
- "Yes, with my wife. She's vegan."
- "Maybe, let me check." Then show the single clarifying email arriving, and reply "still not sure".
- "Please stop emailing me."
- Leave one VIP and one normal guest silent.

Press **Check replies now** on the site and show the status board change: `ACCEPTED`, `CLARIFYING` → `DECLINED`, `DECLINED`.
- "Gemini only labels the reply. My code decides the status and writes every email. Opt-outs are caught in code before Gemini is even called."

## Scene 5: reminders and the close (60 s)

- Show a reminder arriving for the silent guests (2 at most, never after the window closes).
- After the window closes: the host inbox gets `[EV-…] ESCALATION [G…]` for the silent VIP, then `[EV-…] Final headcount`.
- Read the Final headcount aloud: one line per guest in file order, the total including plus-ones, and every dietary category with zeros.
- Guest inbox: the confirmation (seats and diets recorded) and the waitlist email ("You are on the waitlist… We do not currently have a seat for you").
- "VIP parties are seated first, then everyone else by reply time. A party that doesn't fit is waitlisted whole, and a smaller party behind it can still take the seats. It never goes over capacity."

## Scene 6: how it's built (30 s)

- Next.js on Vercel, Neon Postgres, Gmail API with OAuth from the school account, Gemini for labels only, cron-job.org every 2 minutes.
- "Every rule is a tested pure function: 251 automated tests, including the exact Final headcount format, every validation error, and every status change."
- Show the GitHub repo and say the live site deploys automatically from `main`.

## Links to show on screen

- Live: https://basil-brass-rsvp-pearl.vercel.app
- Repo: https://github.com/bhartidivya273-web/basil-brass-rsvp
