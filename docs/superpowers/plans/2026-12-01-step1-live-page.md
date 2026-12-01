# Step 1: Live Upload Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static upload page, `/api/health` and the downloadable template are live on a public Vercel production URL. The URL is built from a public GitHub repo, so marks A, F and G are safe.

**Architecture:** One Next.js App Router app in the project folder (`AI2-mid term/`), which is also the git repo root. `/` is a statically rendered page with a small client component for the upload form. `/api/upload` is a stub for now: it always answers with JSON and never with a 500. Vercel deploys automatically from `main`.

**Tech Stack:** Node.js LTS, Next.js (latest, App Router, TypeScript), React, Vitest, GitHub (`gh` CLI, already logged in as `bhartidivya273-web`), Vercel Hobby (Git import in the dashboard).

**Spec:** `BUILD_SPEC.md` (sections 2, 3, 11, 12 step 1) and `DECISIONS.md`.

## Global Constraints

- The page needs no login and makes no server call on load. Never return a 500: every route is wrapped in try/catch and returns JSON.
- The file input is `name="file"` and accepts `.xlsx`. The upload must work both as a plain `<form>` POST to `/api/upload` and from client-side JS.
- `.env*` is git-ignored except `.env.example`. `.env.example` holds names only: `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `CRON_SECRET`.
- No caterer field, email or code path anywhere.
- The faculty brief PDF (folder `Term 2 AI Mid term - Basil & Brass Events/`) is never committed. The template is published only as `public/template.xlsx`.
- Submit the clean production domain `https://<project>.vercel.app`, never a hashed deployment URL. Vercel Authentication (Deployment Protection) is **Disabled**.
- No Tailwind. Plain CSS only.

## Review Focus

1. **The grader hits a protected URL.** Vercel Authentication left on returns 401 or a login redirect. Test: `curl -sI` the production URL from a logged-out shell and expect `HTTP/2 200` (Task 3).
2. **`/` accidentally becomes dynamic or fetches data on load.** Test: `npm run build` output marks `/` as `○ (Static)` (Task 2).
3. **A grader POSTs to `/api/upload` with no file, a non-multipart body or a GET.** Expect JSON with status 200, 400 or 405, never a 500. Tests in Task 2.
4. **A secret or the brief PDF is committed.** Test: `git ls-files` shows no `.env` and no `.pdf` (Task 3).
5. **The template link 404s.** Test: `curl -sI <url>/template.xlsx` returns 200 (Task 3).

---

### Task 1: Project skeleton and test runner

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `.gitignore`, `.env.example`, `README.md`, `next-env.d.ts` (generated)

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `start`, `test` (`vitest run`). A path alias `@/*` points to the project root.

- [ ] **Step 1:** `git init -b main` in the project folder.
- [ ] **Step 2:** Write `package.json` (name `basil-brass-rsvp`, private, `"engines": {"node": ">=20"}`), then `npm install next@latest react@latest react-dom@latest` and `npm install -D typescript @types/node @types/react @types/react-dom vitest`.
- [ ] **Step 3:** In `.gitignore`, ignore `node_modules`, `.next`, `.vercel`, `.env*` with `!.env.example`, `.DS_Store`, `*.pdf` and `Term 2 AI Mid term - Basil & Brass Events/`.
- [ ] **Step 4:** Write `.env.example` with the six names from Global Constraints. Write `README.md`: what the app is, `npm install`, `npm run dev`, `npm test`, env var names, the live URL (filled in by Task 3).
- [ ] **Step 5:** Run `npx tsc --noEmit`. Expected: no errors.
- [ ] **Step 6:** Commit: `chore: Next.js skeleton, Vitest, env example`.

### Task 2: Page, health route, upload stub, template

**Files:**
- Create: `app/layout.tsx`, `app/page.tsx`, `app/UploadForm.tsx` (client), `app/globals.css`, `app/api/health/route.ts`, `app/api/upload/route.ts`, `public/template.xlsx` (copy of `Term 2 AI Mid term - Basil & Brass Events/BasilBrass_Input_Template.xlsx`)
- Test: `tests/routes.test.ts`

**Interfaces:**
- Produces: `GET /api/health -> 200 {"ok": true}`.
- Produces: `POST /api/upload -> JSON {ok, errors: string[], warnings: string[], event_id: string|null, guests: number, emails_sent: number}`. Step 2 of the spec replaces the stub body but keeps this shape.
- Produces: `app/UploadForm.tsx` renders `<form method="post" action="/api/upload" encType="multipart/form-data">` with `<input type="file" name="file" accept=".xlsx">` and an Upload button. On submit it calls `fetch` and shows the returned `errors` and `warnings`. Without JS, the native POST still works.

- [ ] **Step 1: Write failing tests** in `tests/routes.test.ts`. Call the exported handlers directly with `new Request(...)`:
  - `health GET` returns status 200 and body `{ ok: true }`.
  - `upload POST` with no body returns status 400 and JSON with `ok: false` and `errors.length > 0`.
  - `upload POST` with multipart `file` set to a non-xlsx Blob returns status 400 or 200 with `ok: false`, never 500.
  - `upload GET` returns status 405 with JSON `{ ok: false }`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL (modules not found).
- [ ] **Step 3:** Implement `app/api/health/route.ts`: `export function GET(): Response`, which returns `Response.json({ ok: true })`.
- [ ] **Step 4:** Implement `app/api/upload/route.ts`: `export async function POST(req: Request): Promise<Response>` and `export function GET(): Response`. POST reads `req.formData()` inside try/catch. With no file it returns 400 with `errors: ["No file received. Choose the Basil & Brass .xlsx template and press Upload."]`. Otherwise it returns 200 with `ok: false, errors: ["Upload processing is being built. No emails were sent."]`. Every path returns the full response shape.
- [ ] **Step 5:** Implement the page. `app/page.tsx` is a server component with no data fetching. It has the heading "Basil & Brass RSVP", one line ("Upload one guest list. We email the guests, collect replies, and send the host a final headcount and dietary summary."), `<UploadForm />` and `<a href="/template.xlsx" download>Download the template</a>`. Style it in `app/globals.css` (simple, readable, works at phone width).
- [ ] **Step 6:** Run `npm test`. Expected: 4 passing.
- [ ] **Step 7:** Run `npm run build`. Expected: succeeds, and the route table shows `○ /` (Static).
- [ ] **Step 8:** Run `npm run dev`, open `http://localhost:3000` in the browser pane and check the page renders, the console has zero errors, the template downloads, and uploading any file shows the stub message.
- [ ] **Step 9:** Commit: `feat: static upload page, health route, upload stub, template`.

### Task 3: Publish to GitHub and Vercel, then verify live

**Files:**
- Modify: `README.md` (live URL), `DECISIONS.md` (URL and repo, dated entry)

- [ ] **Step 1:** Run `git ls-files`. Expected: no `.env` file, no `.pdf`, nothing under `Term 2 AI Mid term`.
- [ ] **Step 2:** Run `gh repo create basil-brass-rsvp --public --source . --push`. Expected: a repo URL is printed and `main` is pushed.
- [ ] **Step 3 (Divya, guided):** Sign up or log in at vercel.com with GitHub, choose Add New → Project → import `basil-brass-rsvp`, keep the defaults, Deploy.
- [ ] **Step 4 (Divya, guided):** Project → Settings → Deployment Protection → set Vercel Authentication to **Disabled** → Save.
- [ ] **Step 5:** Run `curl -sI https://<project>.vercel.app`. Expected: `HTTP/2 200`, no `location:` header to a login page. Run `curl -s https://<project>.vercel.app/api/health`. Expected: `{"ok":true}`. Run `curl -sI https://<project>.vercel.app/template.xlsx`. Expected: 200.
- [ ] **Step 6:** Open the production URL in the browser pane and check the page renders with zero console errors.
- [ ] **Step 7:** Check the commit Vercel deployed equals `git rev-parse HEAD` (Vercel dashboard → Deployments, or the deployment's commit SHA).
- [ ] **Step 8:** Add the URL to `README.md` and `DECISIONS.md`. Commit `docs: record live URL`, push, and confirm Vercel redeploys automatically and the URL still returns 200.
