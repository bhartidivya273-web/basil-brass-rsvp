// A black-box test harness. It talks to the app only over public HTTP and imports no app code.
// Every check is binary (pass or fail) and has a severity:
//   CRITICAL  a kill criterion: the app must never do this
//   HIGH      a serious failure
//   LOW       a non-blocking issue

export const SEVERITIES = ["CRITICAL", "HIGH", "LOW"];

/** One HTTP call. Never throws: a network error or timeout comes back as `error`. */
export async function http(ctx, path, init = {}) {
  const started = Date.now();
  try {
    const res = await (ctx.fetch ?? fetch)(new URL(path, ctx.base), { ...init, signal: AbortSignal.timeout(ctx.timeoutMs ?? 60_000) });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, contentType: res.headers.get("content-type") ?? "", text, json, ms: Date.now() - started, error: null };
  } catch (e) {
    return { status: 0, contentType: "", text: "", json: null, ms: Date.now() - started, error: String(e?.message ?? e) };
  }
}

/** POST a workbook as multipart/form-data, field `file`. */
export function upload(ctx, caseId, bytes, name = "guests.xlsx") {
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), name);
  return http(ctx, "/api/upload", { method: "POST", body: form, headers: { "x-qa-case": caseId } });
}

/** A binary assertion with a severity. */
export const check = (name, severity, pass, detail = "") => ({ name, severity, pass: Boolean(pass), detail: pass ? "" : detail });

/** A check that was not run, and why (never counted as a pass). */
export const skip = (name, severity, why) => ({ name, severity, skipped: true, pass: null, detail: why });

/**
 * Runs every case in order. A case returns checks. If a case throws, that is a failure of the
 * case's own severity, so a harness bug can never look like a pass.
 */
export async function runSuite(cases, ctx) {
  const results = [];
  for (const c of cases) {
    let checks;
    const started = Date.now();
    try {
      checks = await c.run(ctx);
    } catch (e) {
      checks = [check(`${c.id} ran without error`, c.severity, false, `The test itself threw: ${String(e?.message ?? e)}`)];
    }
    for (const k of checks) {
      results.push({
        id: checks.length > 1 || k.name !== c.title ? `${c.id}: ${k.name}` : c.id,
        case: c.id,
        title: c.title,
        category: c.category,
        judgment: Boolean(c.judgment),
        severity: k.severity ?? c.severity,
        status: k.skipped ? "SKIP" : k.pass ? "PASS" : "FAIL",
        detail: k.detail,
        ms: Date.now() - started,
      });
    }
  }
  return results;
}

export function summarise(results) {
  const count = (pred) => results.filter(pred).length;
  const failed = results.filter((r) => r.status === "FAIL");
  return {
    total: results.length,
    passed: count((r) => r.status === "PASS"),
    failed: failed.length,
    skipped: count((r) => r.status === "SKIP"),
    failedBySeverity: Object.fromEntries(SEVERITIES.map((s) => [s, failed.filter((r) => r.severity === s).length])),
    killCriteriaTripped: failed.filter((r) => r.severity === "CRITICAL").map((r) => r.id),
    // The suite passes only if nothing CRITICAL or HIGH failed.
    verdict: failed.some((r) => r.severity === "CRITICAL" || r.severity === "HIGH") ? "FAIL" : "PASS",
  };
}

/** The same cases on the same app must give the same pass/fail outcomes. Timing is ignored. */
export function sameOutcomes(a, b) {
  const key = (rs) => rs.map((r) => `${r.id}=${r.status}`).sort().join("\n");
  return key(a) === key(b);
}

export function toMarkdown(report) {
  const s = report.summary;
  const lines = [
    `# Basil & Brass QA report`,
    ``,
    `- App: ${report.base}`,
    `- Run: ${report.startedAt}`,
    `- Mode: ${report.mode}`,
    `- Runs: ${report.runs}${report.runs > 1 ? `, deterministic: ${report.deterministic ? "yes" : "NO"}` : ""}`,
    `- **Verdict: ${s.verdict}** (${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped)`,
    `- Failed by severity: CRITICAL ${s.failedBySeverity.CRITICAL}, HIGH ${s.failedBySeverity.HIGH}, LOW ${s.failedBySeverity.LOW}`,
    s.killCriteriaTripped.length ? `- **KILL CRITERIA TRIPPED:** ${s.killCriteriaTripped.join("; ")}` : `- Kill criteria tripped: none`,
    ``,
  ];
  for (const judgment of [false, true]) {
    const rs = report.results.filter((r) => r.judgment === judgment);
    lines.push(judgment ? `## AI-judgment tests (kept separate from exact assertions)` : `## Exact assertions`, ``);
    if (rs.length === 0) {
      lines.push(judgment ? `None run. Judging replies needs real inbox replies; see the README note.` : `None.`, ``);
      continue;
    }
    lines.push(`| Result | Severity | Check | Detail |`, `|---|---|---|---|`);
    for (const r of rs) lines.push(`| ${r.status} | ${r.severity} | ${r.id.replace(/\|/g, "/")} | ${(r.detail || "").replace(/\|/g, "/").replace(/\n/g, " ")} |`);
    lines.push(``);
  }
  return lines.join("\n");
}
