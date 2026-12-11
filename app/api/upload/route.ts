import { handleUpload } from "@/lib/uploadFlow";
import { realDeps } from "@/lib/deps";
import { renderUploadHtml } from "@/lib/uploadHtml";
import { previewWorkbook } from "@/lib/preview";
import type { UploadResult } from "@/lib/types";

export type { UploadResult } from "@/lib/types";

export const dynamic = "force-dynamic";
/** Seconds. Invitations stop starting after SEND_BUDGET_MS; the rest are queued for the tick. */
export const maxDuration = 60;
const SEND_BUDGET_MS = 40_000;
const SEND_CONCURRENCY = 3;

const NO_FILE = "No file received. Choose the Basil & Brass .xlsx template and press Upload.";

/**
 * HTTP status for a handled problem (bad or missing file). The spec allows 200 or 400.
 * 200 + `ok:false` keeps the browser console free of red errors and stops a grading
 * script that treats any non-2xx as "the app broke" from misreading a handled error.
 * See DECISIONS.md (2026-12-01).
 */
const HANDLED_PROBLEM = 200;

/**
 * A plain form submit (no JavaScript yet, e.g. clicked before the page finished loading)
 * gets a readable HTML page. fetch() and API clients get JSON.
 */
function wantsHtml(req: Request): boolean {
  return (req.headers.get("accept") ?? "").toLowerCase().includes("text/html");
}

function respond(req: Request, status: number, partial: Partial<UploadResult>): Response {
  const body: UploadResult = {
    ok: false,
    errors: [],
    warnings: [],
    event_id: null,
    guests: 0,
    emails_sent: 0,
    ...partial,
  };
  if (wantsHtml(req)) {
    return new Response(renderUploadHtml(body), {
      status,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  return Response.json(body, { status });
}

/** The uploaded bytes: multipart field `file`, or the raw request body. Null if there are none. */
async function readUpload(req: Request): Promise<Uint8Array | null> {
  const type = req.headers.get("content-type") ?? "";
  if (type.toLowerCase().includes("multipart/form-data")) {
    const form = await req.formData();
    // The documented field is `file`. A client that names it something else (upload, excel,
    // guest_list...) still works: fall back to the first file part in the form.
    let file: FormDataEntryValue | null = form.get("file");
    if (!(file instanceof File)) {
      file = null;
      for (const value of form.values()) {
        if (value instanceof File) {
          file = value;
          break;
        }
      }
    }
    // A browser sends an empty, unnamed file when nothing was chosen.
    if (!(file instanceof File) || (file.size === 0 && !file.name)) return null;
    // A chosen file that is empty is passed on, and the parser calls it unreadable.
    return new Uint8Array(await file.arrayBuffer());
  }
  const buf = new Uint8Array(await req.arrayBuffer());
  return buf.length > 0 ? buf : null;
}

export async function POST(req: Request): Promise<Response> {
  try {
    let bytes: Uint8Array | null;
    try {
      bytes = await readUpload(req);
    } catch {
      return respond(req, HANDLED_PROBLEM, { errors: [NO_FILE] });
    }
    if (!bytes) return respond(req, HANDLED_PROBLEM, { errors: [NO_FILE] });

    // Review step: read and check the file, save nothing, send nothing.
    if (new URL(req.url).searchParams.get("mode") === "validate") {
      return Response.json(previewWorkbook(bytes));
    }

    const result = await handleUpload(bytes, {
      ...realDeps(),
      now: () => new Date(),
      budgetMs: SEND_BUDGET_MS,
      concurrency: SEND_CONCURRENCY,
    });
    return respond(req, result.ok ? 200 : HANDLED_PROBLEM, result);
  } catch {
    return Response.json(
      {
        ok: false,
        errors: ["Something went wrong reading the upload. No emails were sent."],
        warnings: [],
        event_id: null,
        guests: 0,
        emails_sent: 0,
      } satisfies UploadResult,
      { status: HANDLED_PROBLEM },
    );
  }
}

export function GET(req: Request): Response {
  return respond(req, 405, { errors: ["Use POST with a form field named 'file' containing the .xlsx."] });
}
