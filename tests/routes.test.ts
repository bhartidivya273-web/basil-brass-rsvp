import { describe, it, expect } from "vitest";
import { GET as healthGET } from "@/app/api/health/route";
import { GET as uploadGET, POST as uploadPOST } from "@/app/api/upload/route";

const SHAPE_KEYS = ["ok", "errors", "warnings", "event_id", "guests", "emails_sent"];

describe("GET /api/health", () => {
  it("returns 200 { ok: true }", async () => {
    const res = healthGET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("/api/upload", () => {
  it("POST with no body returns 400 JSON with an error", async () => {
    const res = await uploadPOST(new Request("http://x/api/upload", { method: "POST" }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.errors.length).toBeGreaterThan(0);
    expect(Object.keys(body).sort()).toEqual([...SHAPE_KEYS].sort());
  });

  it("POST with a non-xlsx file never returns 500", async () => {
    const fd = new FormData();
    fd.set("file", new Blob(["hello"], { type: "text/plain" }), "notes.txt");
    const res = await uploadPOST(new Request("http://x/api/upload", { method: "POST", body: fd }));
    expect([200, 400]).toContain(res.status);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.errors.length).toBeGreaterThan(0);
  });

  it("POST with a JSON body (not multipart) returns 400 JSON", async () => {
    const res = await uploadPOST(
      new Request("http://x/api/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).ok).toBe(false);
  });

  it("GET returns 405 JSON", async () => {
    const res = uploadGET();
    expect(res.status).toBe(405);
    expect((await res.json()).ok).toBe(false);
  });
});
