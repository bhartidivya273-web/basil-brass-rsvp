import type { UploadResult } from "@/app/api/upload/route";

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const list = (items: string[], cls: string) =>
  items.length ? `<ul class="${cls}">${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : "";

/** A small standalone results page for plain (non-JavaScript) form submits. */
export function renderUploadHtml(r: UploadResult): string {
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const headline = r.ok
    ? `<p><strong>${esc(r.event_id ?? "")}</strong>: file is valid. ${plural(r.guests, "guest")}, ${plural(
        r.emails_sent,
        "invitation",
      )} sent.</p>`
    : `<p><strong>No emails were sent to guests.</strong></p>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Upload result · Basil &amp; Brass RSVP</title>
<style>
body{margin:0;background:#f7f4ee;color:#1f1d1a;font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:680px;margin:0 auto;padding:48px 16px}
.msg{padding:14px 16px;border-radius:8px;background:${r.ok ? "#edf5ee" : "#fbeeee"};color:${r.ok ? "#1f1d1a" : "#9b2c2c"}}
.msg p{margin:0}.msg ul{margin:8px 0 0;padding-left:20px}.warnings{color:#7a5a12}
a{color:#3f6b45;font-weight:600}
</style></head>
<body><main>
<h1>Upload result</h1>
<div class="msg">${headline}${list(r.errors, "errors")}${list(r.warnings, "warnings")}</div>
<p><a href="/">Back to upload</a></p>
</main></body></html>`;
}
