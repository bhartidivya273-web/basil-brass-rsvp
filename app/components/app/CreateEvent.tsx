"use client";

import { useRef, useState } from "react";
import type { Preview } from "@/lib/preview";
import type { UploadResult } from "@/lib/types";
import type { SandboxConfig } from "@/lib/sandbox";
import { generateIllustrativeVenue } from "@/lib/seating";
import { dayTime, I, plural, Badge } from "./ui";
import VenueMap from "./VenueMap";

type Step = "upload" | "review" | "launch" | "done";

const size = (b: number) => (b < 1024 ? `${b} B` : `${(b / 1024).toFixed(1)} KB`);

/**
 * Upload → Review → Launch. Nothing is saved or sent until the host presses Launch. The Review
 * step shows exactly what was read from the file, including problems, before anything happens.
 */
export default function CreateEvent({
  existingEventId,
  onLaunched,
  onSandbox,
  onSample,
}: {
  existingEventId: string | null;
  onLaunched: (eventId: string) => void;
  onSandbox: (config: SandboxConfig) => void;
  onSample: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [launched, setLaunched] = useState<UploadResult | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [layoutChoice, setLayoutChoice] = useState<"continue" | null>(null);

  async function review(f: File) {
    setFile(f);
    setBusy(true);
    setError("");
    setPreview(null);
    setLayoutChoice(null);
    setConfirmReplace(false);
    try {
      const form = new FormData();
      form.set("file", f);
      const res = await fetch("/api/upload?mode=validate", { method: "POST", body: form });
      setPreview((await res.json()) as Preview);
      setStep("review");
    } catch {
      setError("The file couldn't be checked. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // Choosing or dropping a file only selects it. The host (or a script) then presses
  // "Upload" or "Preview first"; nothing moves on by itself.
  function pick(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    setFile(f);
    setError("");
    setLaunched(null);
  }

  async function launch(direct?: File) {
    const f = direct ?? file;
    if (!f) return;
    if (direct) setFile(direct);
    setBusy(true);
    setError("");
    setLaunched(null);
    try {
      const form = new FormData();
      form.set("file", f);
      const res = await fetch("/api/upload", { method: "POST", body: form });
      const result = (await res.json()) as UploadResult;
      setLaunched(result);
      if (result.ok) {
        setStep("done");
        onLaunched(result.event_id ?? preview?.event?.event_id ?? "");
      }
    } catch {
      setError("The launch didn't reach the server. Nothing was sent. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const sameEvent = !!preview?.event && existingEventId === preview.event.event_id;
  const venueProblems = (preview?.venue_issues.length ?? 0) > 0;
  const canLaunch = !!preview?.ok && !busy && (!sameEvent || confirmReplace) && (!venueProblems || layoutChoice === "continue");

  function sandboxFromPreview() {
    if (!preview?.event) return;
    const e = preview.event;
    onSandbox({
      event: { event_id: e.event_id, event_name: e.event_name, venue_capacity: e.venue_capacity, reminder_gap_minutes: e.reminder_gap_minutes, rsvp_window_minutes: e.rsvp_window_minutes, venue_name: preview.extras?.venue_name, event_type: preview.extras?.event_type, event_start_local: preview.extras?.event_start_local, timezone: preview.extras?.timezone },
      guests: preview.guests.map((g) => ({ guest_id: g.guest_id, name: g.name, vip: g.vip, preferred_table_id: g.preferred_table_id, group_label: g.group_label })),
      replies: preview.demo_replies,
      venue: preview.venue,
    });
  }

  const steps: { key: Step; label: string }[] = [
    { key: "upload", label: "Upload" },
    { key: "review", label: "Review" },
    { key: "launch", label: "Launch" },
  ];
  const idx = step === "done" ? 3 : steps.findIndex((s) => s.key === step);

  return (
    <div className="stack">
      <ol className="steps" aria-label="Event setup">
        {steps.map((s, i) => (
          <li key={s.key} className={i === idx ? "is-on" : i < idx ? "is-done" : ""} aria-current={i === idx ? "step" : undefined}>
            <b>{i < idx ? "✓" : i + 1}</b>
            {s.label}
          </li>
        ))}
      </ol>

      {step === "upload" && (
        <>
          <div className="grid-2">
            {/* A real form: without JavaScript (a script, or a click before the page has loaded) the
                browser posts the file straight to /api/upload and gets the server's result page.
                With JavaScript the same buttons work in place: Upload sends, Preview first opens the Review step. */}
            <form
              className="stack"
              method="post"
              action="/api/upload"
              encType="multipart/form-data"
              onSubmit={(e) => {
                e.preventDefault();
                const f = input.current?.files?.[0] ?? file;
                if (!f) {
                  input.current?.click();
                  return;
                }
                // Only "Preview first" opens the Review step. "Upload", the Enter key and a scripted
                // submit with no button all send, as an upload should.
                const preview = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "review";
                if (preview) void review(f);
                else void launch(f);
              }}
            >
              <label
                htmlFor="file"
                className={`drop${over ? " is-over" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(true);
                }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(false);
                  pick(e.dataTransfer.files);
                }}
              >
                <span style={{ color: "var(--iris)" }}>{I.upload}</span>
                <b style={{ fontFamily: "var(--head)", fontSize: 16 }}>{busy ? "Working on your file…" : file ? file.name : "Drop your guest list here"}</b>
                <span className="muted">{file ? "File selected. Choose a button below. Replace it by dropping or choosing another." : "or choose an .xlsx file, then press Upload."}</span>
                <input ref={input} id="file" name="file" type="file" accept=".xlsx" className="sr-only" disabled={busy} onChange={(e) => pick(e.target.files)} />
              </label>
              {error && <p className="callout bad" role="alert">{error}</p>}
              {launched && !launched.ok && (
                <div className="callout bad" role="alert">
                  <b>Nothing was sent to guests.</b>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{launched.errors.map((m, i) => <li key={i}>{m}</li>)}</ul>
                  {launched.warnings.map((w, i) => <p key={i} style={{ margin: "6px 0 0" }}>{w}</p>)}
                </div>
              )}
              <div className="cta" style={{ marginTop: 0 }}>
                {/* "Upload" is first, so it is also the default submit (Enter key, scripts, no JavaScript).
                    It does what the brief says an upload does: invitations go out straight away. */}
                <button type="submit" name="mode" value="send" className="btn btn-primary" disabled={busy}>
                  {busy ? "Sending invitations…" : "Upload"}
                </button>
                <button type="submit" name="mode" value="review" className="btn btn-quiet" disabled={busy}>
                  Preview first (sends nothing)
                </button>
                <a className="btn btn-quiet" href="/template.xlsx" download>Download the template</a>
                <a className="btn btn-quiet" href="/template-enhanced.xlsx" download>Download the venue template</a>
                <button type="button" className="btn btn-ghost" onClick={onSample}>{I.play} Explore a sample event</button>
              </div>
              <p className="muted small" style={{ margin: 0 }}>
                <b>Upload</b> invites every guest straight away if the file is valid (a running event with the same ID
                is replaced). A broken file is never sent to guests: the problems are shown here and emailed to the host.{" "}
                <b>Preview first</b> shows what was read and sends nothing until you press Launch invitations.
              </p>
            </form>
            <div className="card">
              <div className="card-h"><h2>What the file needs</h2></div>
              <dl className="kv" style={{ gridTemplateColumns: "7.5em minmax(0,1fr)" }}>
                <dt>Required</dt>
                <dd>A Guests sheet (guest_id, name, email, vip) and an Event sheet (event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes).</dd>
                <dt>Optional</dt>
                <dd>Tables, Seats and Venue_Layout draw your real venue and your seating preferences. Event details such as venue name and start time personalise the event. None of it is needed.</dd>
              </dl>
              <p className="muted small" style={{ marginTop: 12 }}>Planned seats are your preferences, not reservations. Replies decide who attends; fixed rules decide the seats.</p>
            </div>
          </div>
        </>
      )}

      {(step === "review" || step === "launch") && preview && (
        <ReviewPanel preview={preview} file={file} step={step} layoutChoice={layoutChoice} setLayoutChoice={setLayoutChoice} sameEvent={sameEvent} confirmReplace={confirmReplace} setConfirmReplace={setConfirmReplace} />
      )}

      {step === "review" && preview?.ok && (
        <p className="callout warn" role="status" style={{ margin: 0 }}>
          <b>Nothing has been sent yet.</b> This is a preview. Press <b>Continue to launch</b>, then{" "}
          <b>Launch invitations</b>, to email your guests.
        </p>
      )}

      {step === "review" && preview && (
        <div className="cta no-print" style={{ marginTop: 0 }}>
          <button type="button" className="btn btn-ghost" onClick={() => { setStep("upload"); setPreview(null); setFile(null); }}>Choose a different file</button>
          {preview.ok && <button type="button" className="btn btn-quiet" onClick={() => input.current?.click()}>Replace file</button>}
          {preview.ok && preview.demo_reply_count > 0 && <button type="button" className="btn btn-quiet" onClick={sandboxFromPreview}>{I.play} Rehearse in the sandbox</button>}
          {preview.ok ? (
            <button type="button" className="btn btn-primary" onClick={() => setStep("launch")}>Continue to launch</button>
          ) : (
            <button type="button" className="btn btn-quiet" onClick={() => void launch()} disabled={busy} title="Emails these problems to the host. No guest is emailed.">Email these problems to the host</button>
          )}
          <input type="file" accept=".xlsx" className="sr-only" ref={input} onChange={(e) => { const f = e.target.files?.[0]; if (f) void review(f); }} aria-label="Replace the file" />
        </div>
      )}

      {step === "launch" && preview?.event && (
        <div className="card">
          <div className="card-h"><h2>Launch invitations</h2></div>
          <p>
            When you launch, <b>{plural(preview.guests.length, "guest")}</b> each get one invitation by email, asking whether they are coming, who they bring and any dietary needs. Replies are read automatically; guests who haven&apos;t replied get up to two reminders {preview.event.reminder_gap_minutes} minutes apart; the RSVP window closes {preview.event.rsvp_window_minutes} minutes after the first invitation, and <b>{preview.event.host_email}</b> then receives one final headcount.
          </p>
          <p className="muted small" style={{ marginTop: 8 }}>Only guests and the host are contacted, never the caterer.</p>
          {error && <p className="callout bad" role="alert" style={{ marginTop: 10 }}>{error}</p>}
          {launched && !launched.ok && (
            <div className="callout bad" role="alert" style={{ marginTop: 10 }}>
              <b>Not launched.</b> {launched.errors.join(" ")}
            </div>
          )}
          {!canLaunch && (sameEvent && !confirmReplace) && <p className="callout warn" style={{ marginTop: 10 }}>This event ID is already running. Confirm on the Review step that you want to replace it.</p>}
          <div className="cta">
            <button type="button" className="btn btn-ghost" onClick={() => setStep("review")} disabled={busy}>Back</button>
            <button type="button" className="btn btn-primary" onClick={() => void launch()} disabled={!canLaunch}>
              {busy ? "Sending invitations…" : "Launch invitations"}
            </button>
          </div>
        </div>
      )}

      {step === "done" && launched?.ok && (
        <div className="card">
          <div className="card-h"><h2>Invitations launched</h2><Badge tone="ok">Live</Badge></div>
          <p>{plural(launched.emails_sent, "invitation")} sent for {launched.event_id}.</p>
          {launched.warnings.map((w) => <p key={w} className="callout warn" style={{ marginTop: 8 }}>{w}</p>)}
        </div>
      )}
    </div>
  );
}

function ReviewPanel({
  preview,
  file,
  step,
  layoutChoice,
  setLayoutChoice,
  sameEvent,
  confirmReplace,
  setConfirmReplace,
}: {
  preview: Preview;
  file: File | null;
  step: Step;
  layoutChoice: "continue" | null;
  setLayoutChoice: (v: "continue" | null) => void;
  sameEvent: boolean;
  confirmReplace: boolean;
  setConfirmReplace: (v: boolean) => void;
}) {
  const e = preview.event;
  const rows: { ok: boolean; text: string }[] = [
    { ok: true, text: `Workbook read${file ? ` (${file.name}, ${size(file.size)})` : ""}` },
    { ok: !!e, text: e ? `Event details found: ${e.event_name} (${e.event_id})` : "Event details could not be read" },
    { ok: preview.guests.length > 0 && preview.ok, text: preview.ok ? `${plural(preview.guests.length, "guest")} validated, ${preview.vip_count} VIP` : "The guest list has problems" },
  ];
  if (preview.formats.venue) rows.push({ ok: !!preview.venue, text: preview.venue ? `Venue layout generated: ${plural(preview.venue.tables.length, "table")}, ${preview.venue.tables.reduce((s, t) => s + t.capacity, 0)} chairs` : "The venue layout has problems (optional)" });
  const illustrative = preview.venue ? null : e ? generateIllustrativeVenue(e.venue_capacity) : null;

  return (
    <div className="stack">
      <div className="grid-2e">
        <div className="card">
          <div className="card-h"><h2>What was read</h2>{preview.ok ? <Badge tone="warn">Preview: not sent yet</Badge> : <Badge tone="bad">Needs fixing</Badge>}</div>
          <ul className="list" aria-label="Checks">
            {rows.map((r, i) => (
              <li key={i} className="check-row" style={{ "--i": i } as React.CSSProperties}>
                <span className={`badge ${r.ok ? "badge-ok" : "badge-bad"}`} aria-hidden="true">{r.ok ? "✓" : "✕"}</span>
                <span>{r.text}</span>
              </li>
            ))}
          </ul>
          {preview.errors.length > 0 && (
            <div className="callout bad" role="alert" style={{ marginTop: 12 }}>
              <b>Fix these, then upload again.</b> No guest has been emailed.
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{preview.errors.map((m, i) => <li key={i}>{m}</li>)}</ul>
            </div>
          )}
          {preview.warnings.map((w, i) => <p key={i} className="callout warn" style={{ marginTop: 10 }}>{w}</p>)}
        </div>

        {e && (
          <div className="card">
            <div className="card-h"><h2>Event</h2></div>
            <dl className="kv">
              <dt>Name</dt><dd>{e.event_name} · {e.event_id}</dd>
              <dt>Venue</dt><dd>{preview.extras?.venue_name ?? "Not provided"}{preview.extras?.event_type ? ` · ${preview.extras.event_type}` : ""}</dd>
              <dt>Event starts</dt><dd>{preview.extras?.event_start_local ?? "Not provided"}{preview.extras?.timezone ? ` (${preview.extras.timezone})` : ""}</dd>
              <dt>Venue capacity</dt><dd>{e.venue_capacity} people, guests and plus-ones together</dd>
              <dt>Guests invited</dt><dd>{preview.guests.length} · {preview.vip_count} VIP</dd>
              <dt>Reminders</dt><dd>Every {e.reminder_gap_minutes} min, two at most</dd>
              <dt>RSVP window</dt><dd>Closes {e.rsvp_window_minutes} min after the first invitation (this is not the event start)</dd>
              <dt>Report goes to</dt><dd>{e.host_email}</dd>
            </dl>
          </div>
        )}
      </div>

      {preview.venue_issues.length > 0 && (
        <div className="card">
          <div className="card-h"><h2>The venue layout has problems</h2><Badge tone="warn">Optional</Badge></div>
          <p className="muted">Invitations don&apos;t depend on the layout. Fix the rows below and upload again, or continue without the layout and the event will use an illustrative capacity map.</p>
          <div className="tbl-wrap" style={{ marginTop: 10 }}>
            <table className="tbl">
              <thead><tr><th>Sheet</th><th>Row</th><th>Field</th><th>What is wrong</th><th>How to fix it</th></tr></thead>
              <tbody>
                {preview.venue_issues.map((v, i) => (
                  <tr key={i} style={{ cursor: "default" }}><td>{v.sheet}</td><td>{v.row ?? "–"}</td><td>{v.field ?? "–"}</td><td>{v.problem}</td><td>{v.fix}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {step === "review" && (
            <label style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center" }}>
              <input type="checkbox" checked={layoutChoice === "continue"} onChange={(ev) => setLayoutChoice(ev.target.checked ? "continue" : null)} />
              Continue without the venue layout
            </label>
          )}
        </div>
      )}
      {preview.demo_issues.length > 0 && <p className="callout warn">The sandbox replies in this file have problems: {preview.demo_issues.map((d) => d.problem).join(" ")}</p>}

      {sameEvent && step === "review" && (
        <label className="callout warn" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={confirmReplace} onChange={(ev) => setConfirmReplace(ev.target.checked)} />
          This event ID is already running. Launching again replaces it and sends the invitations again.
        </label>
      )}

      {preview.ok && (preview.venue || illustrative) && (
        <div className="card">
          <div className="card-h"><h2>Venue preview</h2><p>{preview.venue ? "From your file" : "Illustrative: you did not supply a layout"}</p></div>
          <VenueMap venue={(preview.venue ?? illustrative)!} illustrative={!preview.venue} guests={[]} closed={false} plan={null} allocation={[]} compact />
        </div>
      )}

      {preview.ok && (
        <div className="card">
          <div className="card-h"><h2>Guests</h2><p>{preview.guests.length} invited</p></div>
          <div className="tbl-wrap" style={{ maxHeight: 280, overflow: "auto" }}>
            <table className="tbl">
              <thead><tr><th>Guest</th><th>VIP</th><th>Table preference</th><th>Group</th></tr></thead>
              <tbody>
                {preview.guests.map((g) => (
                  <tr key={g.guest_id} style={{ cursor: "default" }}>
                    <td><div className="who"><b>{g.name}</b><span>{g.guest_id}</span></div></td>
                    <td>{g.vip ? <Badge tone="coral">VIP</Badge> : "–"}</td>
                    <td>{g.preferred_table_id ?? "–"}</td>
                    <td>{g.group_label ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <span className="sr-only">{dayTime(new Date())}</span>
    </div>
  );
}
