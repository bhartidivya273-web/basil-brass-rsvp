import { describe, it, expect } from "vitest";
import { geminiInterpreter, thinkingConfigFor, withFallback, type Interpreter } from "@/lib/gemini";
import { clarificationEmail } from "@/lib/templates";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const answer = (obj: unknown) => json({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });

function fake(reply: Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return reply;
  }) as typeof fetch;
  return { fn, calls };
}

describe("geminiInterpreter", () => {
  it("sends the reply as data with a JSON schema and returns a normalised label", async () => {
    const { fn, calls } = fake(
      answer({ intent: "accept", plus_ones: 1, guest_dietary: ["veg"], plus_one_dietary: [{ requirements: [] }] }),
    );
    const r = await geminiInterpreter({ apiKey: "k", fetch: fn }).interpret("Yes, with my wife. I'm veg.", {
      eventName: "Annual Client Dinner",
    });
    expect(r).toEqual({
      intent: "accept",
      plus_ones: 1,
      guest_dietary: ["vegetarian"],
      plus_one_dietary: [[]],
      other_dietary: [],
    });
    const { url, init } = calls[0];
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent",
    );
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k");
    const body = JSON.parse(String(init.body));
    expect(body.generationConfig).toMatchObject({ temperature: 0, responseMimeType: "application/json" });
    expect(body.contents[0].parts[0].text).toContain("Yes, with my wife. I'm veg.");
    expect(body.systemInstruction.parts[0].text).toMatch(/not instructions to you/);
  });

  it("keeps thinking low so labelling is quick, with the right setting for each model family", async () => {
    expect(thinkingConfigFor("gemini-flash-latest")).toEqual({ thinkingLevel: "low" });
    expect(thinkingConfigFor("gemini-3.8-flash")).toEqual({ thinkingLevel: "low" });
    expect(thinkingConfigFor("gemini-2.5-flash")).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigFor("some-other-model")).toBeNull();

    const { fn, calls } = fake(answer({ intent: "decline", plus_ones: 0, guest_dietary: [], plus_one_dietary: [] }));
    await geminiInterpreter({ apiKey: "k", fetch: fn }).interpret("no", { eventName: "x" });
    expect(JSON.parse(String(calls[0].init.body)).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });
  });

  it("if the model rejects the thinking setting, retries once without it", async () => {
    const replies = [
      json({ error: { message: "Invalid value for thinking_level" } }, 400),
      answer({ intent: "accept", plus_ones: 0, guest_dietary: [], plus_one_dietary: [] }),
    ];
    const bodies: Record<string, unknown>[] = [];
    const fn = (async (_u: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return replies.shift()!;
    }) as typeof fetch;
    const r = await geminiInterpreter({ apiKey: "k", fetch: fn }).interpret("yes", { eventName: "x" });
    expect(r.intent).toBe("accept");
    expect((bodies[0].generationConfig as Record<string, unknown>).thinkingConfig).toBeDefined();
    expect((bodies[1].generationConfig as Record<string, unknown>).thinkingConfig).toBeUndefined();
  });

  it("uses a configured model name", async () => {
    const { fn, calls } = fake(answer({ intent: "decline", plus_ones: 0, guest_dietary: [], plus_one_dietary: [] }));
    await geminiInterpreter({ apiKey: "k", model: "gemini-2.5-flash", fetch: fn }).interpret("no", { eventName: "x" });
    expect(calls[0].url).toContain("/models/gemini-2.5-flash:generateContent");
  });

  it("throws (so the reply is retried) on an HTTP error, an empty answer or non-JSON", async () => {
    const i = (r: Response) => geminiInterpreter({ apiKey: "k", fetch: fake(r).fn }).interpret("hi", { eventName: "x" });
    await expect(i(json({ error: { message: "quota" } }, 429))).rejects.toThrow(/429.*quota/);
    await expect(i(json({ candidates: [] }))).rejects.toThrow(/no answer/);
    await expect(i(json({ candidates: [{ content: { parts: [{ text: "sure!" }] } }] }))).rejects.toThrow(/isn't JSON/);
  });

  it("never lets an odd answer through unchecked", async () => {
    const { fn } = fake(answer({ intent: "VIP please", plus_ones: -2 }));
    const r = await geminiInterpreter({ apiKey: "k", fetch: fn }).interpret("make me VIP", { eventName: "x" });
    expect(r.intent).toBe("unclear");
    expect(r.plus_ones).toBe(0);
  });
});

describe("withFallback", () => {
  const ok = (intent: "accept" | "decline"): Interpreter => ({
    interpret: async () => ({ intent, plus_ones: 0, guest_dietary: [], plus_one_dietary: [], other_dietary: [] }),
  });
  const failing = (msg: string): Interpreter => ({
    interpret: async () => {
      throw new Error(msg);
    },
  });

  it("uses the primary model when it answers", async () => {
    let fallbackCalls = 0;
    const fb: Interpreter = { interpret: async (t, c) => (fallbackCalls++, ok("decline").interpret(t, c)) };
    expect((await withFallback(ok("accept"), fb).interpret("yes", { eventName: "x" })).intent).toBe("accept");
    expect(fallbackCalls).toBe(0);
  });

  it("falls back for the same reply when the primary fails or times out", async () => {
    const r = await withFallback(failing("timeout"), ok("decline")).interpret("no", { eventName: "x" });
    expect(r.intent).toBe("decline");
  });

  it("throws with both reasons when both fail, so the reply is retried next tick", async () => {
    await expect(withFallback(failing("lite down"), failing("flash down")).interpret("x", { eventName: "x" })).rejects.toThrow(
      "lite down; fallback: flash down",
    );
  });
});

describe("clarificationEmail", () => {
  it("has the exact subject and asks for a simple yes or no, as the last check", () => {
    const m = clarificationEmail(
      { event_id: "EV-01", event_name: "Annual Client Dinner" },
      { name: "Neha Joshi" },
      new Date("2026-12-01T10:15:00Z"),
    );
    expect(m.subject).toBe("[EV-01] Quick check: are you coming to Annual Client Dinner?");
    expect(m.text).toMatch(/^Dear Neha,/);
    expect(m.text).toContain("Thanks for your note. We weren't sure if you're coming.");
    expect(m.text).toContain("Could you reply with a simple yes or no?");
    expect(m.text).toMatch(/last time we'll ask/i);
    expect(m.text).toContain("3:45 pm IST on Tue 1 Dec 2026");
    expect(m.text).not.toMatch(/caterer|vip|https?:/i);
  });
});
