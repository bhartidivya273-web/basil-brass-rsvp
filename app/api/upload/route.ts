export const dynamic = "force-dynamic";

/** The JSON every /api/upload response returns, success or failure. */
export type UploadResult = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  event_id: string | null;
  guests: number;
  emails_sent: number;
};

function result(status: number, partial: Partial<UploadResult>): Response {
  const body: UploadResult = {
    ok: false,
    errors: [],
    warnings: [],
    event_id: null,
    guests: 0,
    emails_sent: 0,
    ...partial,
  };
  return Response.json(body, { status });
}

const NOT_XLSX = "This file isn't a readable .xlsx. Upload the Basil & Brass template.";

/** An .xlsx file is a zip archive, so it starts with the bytes "PK". */
async function looksLikeXlsx(file: File): Promise<boolean> {
  if (file.size < 4) return false;
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return head[0] === 0x50 && head[1] === 0x4b;
}

export async function POST(req: Request): Promise<Response> {
  try {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return result(400, {
        errors: ["No file received. Choose the Basil & Brass .xlsx template and press Upload."],
      });
    }

    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return result(400, {
        errors: ["No file received. Choose the Basil & Brass .xlsx template and press Upload."],
      });
    }

    if (!(await looksLikeXlsx(file))) {
      return result(400, { errors: [NOT_XLSX] });
    }

    // Step 1 stub: parsing, validation and emails arrive in later steps.
    return result(200, {
      errors: ["Upload processing is being built. No emails were sent."],
    });
  } catch {
    return result(400, { errors: ["Something went wrong reading the upload. No emails were sent."] });
  }
}

export function GET(): Response {
  return result(405, { errors: ["Use POST with a form field named 'file' containing the .xlsx."] });
}
