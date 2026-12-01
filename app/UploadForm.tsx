"use client";

import { useState } from "react";
import type { UploadResult } from "@/lib/types";
import { UPLOADED_EVENT } from "./StatusBoard";

type State =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "done"; result: UploadResult }
  | { kind: "failed"; message: string };

/**
 * A plain <form> that POSTs to /api/upload, so it works without JavaScript.
 * With JavaScript, it submits with fetch and shows the result on the page.
 */
export default function UploadForm() {
  const [state, setState] = useState<State>({ kind: "idle" });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState({ kind: "sending" });
    try {
      const res = await fetch("/api/upload", { method: "POST", body: new FormData(e.currentTarget) });
      const result = (await res.json()) as UploadResult;
      setState({ kind: "done", result });
      if (result.ok) window.dispatchEvent(new Event(UPLOADED_EVENT));
    } catch {
      setState({ kind: "failed", message: "Could not reach the server. Please try again." });
    }
  }

  return (
    <>
      <form method="post" action="/api/upload" encType="multipart/form-data" onSubmit={onSubmit}>
        <label htmlFor="file">Guest list (.xlsx)</label>
        <input
          id="file"
          type="file"
          name="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          required
        />
        <button type="submit" disabled={state.kind === "sending"}>
          {state.kind === "sending" ? "Uploading…" : "Upload"}
        </button>
      </form>

      <div aria-live="polite">
        {state.kind === "failed" && <p className="msg error">{state.message}</p>}
        {state.kind === "done" && <ResultView result={state.result} />}
      </div>
    </>
  );
}

function ResultView({ result }: { result: UploadResult }) {
  return (
    <div className={`msg ${result.ok ? "ok" : "error"}`}>
      {result.ok ? (
        <p>
          <strong>{result.event_id}</strong>: file is valid. {result.guests}{" "}
          {result.guests === 1 ? "guest" : "guests"}, {result.emails_sent}{" "}
          {result.emails_sent === 1 ? "invitation" : "invitations"} sent.
        </p>
      ) : (
        <p>
          <strong>No emails were sent to guests.</strong>
        </p>
      )}
      {result.errors.length > 0 && (
        <ul>
          {result.errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
      {result.warnings.length > 0 && (
        <ul className="warnings">
          {result.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
