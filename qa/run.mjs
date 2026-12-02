#!/usr/bin/env node
// Usage: node qa/run.mjs --base http://localhost:3000 [--repeat 2] [--out qa/reports]
//        [--allow-side-effects --live-guest a@x --live-host b@y]
// Black-box: public HTTP only. Writes report.json and report.md. Exits 1 on any CRITICAL or HIGH failure.
import { mkdirSync, writeFileSync } from "node:fs";
import { buildCases } from "./cases.mjs";
import { http, runSuite, sameOutcomes, summarise, toMarkdown } from "./harness.mjs";

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : dflt;
};
const flag = (name) => args.includes(`--${name}`);

const base = opt("base", "http://localhost:3000");
const repeat = Math.max(1, Number(opt("repeat", "1")) || 1);
const out = opt("out", "qa/reports");

const ctx = {
  base,
  allowSideEffects: flag("allow-side-effects"),
  liveGuest: opt("live-guest", ""),
  liveHost: opt("live-host", ""),
  config: null,
};

const status = await http(ctx, "/api/status");
ctx.config = status.json?.config ?? null;
if (!ctx.config) {
  console.error(`Could not read ${base}/api/status (HTTP ${status.status}${status.error ? `, ${status.error}` : ""}). Is the app running?`);
}
const mode = ctx.config?.gmail
  ? ctx.allowSideEffects
    ? "side effects ALLOWED (the app can send real email)"
    : "read-only (the app can send email, so tests that would send are skipped)"
  : "isolated (the app has no email settings, nothing can be sent)";

const runs = [];
for (let i = 0; i < repeat; i++) runs.push(await runSuite(buildCases(), ctx));
const results = runs[0];
const report = {
  base,
  startedAt: new Date().toISOString(),
  mode,
  runs: repeat,
  deterministic: runs.every((r) => sameOutcomes(r, runs[0])),
  summary: summarise(results),
  results,
};

mkdirSync(out, { recursive: true });
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
writeFileSync(`${out}/report.md`, toMarkdown(report));

for (const r of results.filter((x) => x.status === "FAIL")) console.log(`FAIL [${r.severity}] ${r.id}\n     ${r.detail}`);
const s = report.summary;
console.log(`\n${s.verdict}: ${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped. ${mode}.`);
if (repeat > 1) console.log(`Deterministic across ${repeat} runs: ${report.deterministic ? "yes" : "NO"}`);
console.log(`Report: ${out}/report.md and ${out}/report.json`);
process.exit(s.verdict === "PASS" && report.deterministic ? 0 : 1);
