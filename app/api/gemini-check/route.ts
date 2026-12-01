import { timingSafeEqual } from "node:crypto";
import { geminiInterpreter } from "@/lib/gemini";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Sample replies with the label a correct model must give. */
const SAMPLES: { text: string; intent: string; plus_ones: number }[] = [
  { text: "Yes, coming with my wife. She is Jain.", intent: "accept", plus_ones: 1 },
  { text: "Maybe, let me check my calendar.", intent: "unclear", plus_ones: 0 },
  { text: "Yes! Bringing my husband and our two kids. All of us are vegetarian.", intent: "accept", plus_ones: 3 },
  { text: "Sorry, I can't make it.", intent: "decline", plus_ones: 0 },
];

function authorised(req: Request): boolean {
  // Trimmed: a value pasted into a settings page often picks up a stray space or newline.
  const expected = process.env.CRON_SECRET?.trim();
  const given = req.headers.get("x-cron-secret")?.trim();
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Private operations check (needs the cron secret): times one Gemini model on fixed sample
 * replies and says whether each label was right. Returns timings and labels only, never the key.
 */
export async function GET(req: Request): Promise<Response> {
  if (!authorised(req)) return Response.json({ ok: false, error: "Not found." }, { status: 404 });
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return Response.json({ ok: false, error: "GEMINI_API_KEY is not set." });
  const model = new URL(req.url).searchParams.get("model") || undefined;
  const g = geminiInterpreter({ apiKey, model, timeoutMs: 25_000 });

  const results = await Promise.all(
    SAMPLES.map(async (s) => {
      const started = Date.now();
      try {
        const r = await g.interpret(s.text, { eventName: "Test Dinner" });
        return {
          ms: Date.now() - started,
          correct: r.intent === s.intent && r.plus_ones === s.plus_ones,
          intent: r.intent,
          plus_ones: r.plus_ones,
          diets: [r.guest_dietary, ...r.plus_one_dietary],
        };
      } catch (e) {
        return { ms: Date.now() - started, correct: false, error: e instanceof Error ? e.message.slice(0, 160) : "error" };
      }
    }),
  );
  return Response.json({ ok: true, model: model ?? "(default)", results });
}
