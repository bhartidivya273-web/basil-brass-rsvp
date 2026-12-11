import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { GUEST_HEADERS, eventWith, goodWorkbook } from "./helpers/makeWorkbook";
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
  it("POST with no body returns 200 JSON with ok:false with an error", async () => {
    const res = await uploadPOST(new Request("http://x/api/upload", { method: "POST" }));
    expect(res.status).toBe(200);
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

  it("POST with a chosen but empty file says the file isn't a readable .xlsx", async () => {
    const fd = new FormData();
    fd.set("file", new Blob([]), "guests.xlsx");
    const res = await uploadPOST(new Request("http://x/api/upload", { method: "POST", body: fd }));
    expect(res.status).toBe(200);
    expect((await res.json()).errors).toEqual([
      "This file isn't a readable .xlsx. Upload the Basil & Brass template.",
    ]);
  });

  it("POST with no file chosen in the form says no file was received", async () => {
    const fd = new FormData();
    fd.set("file", new File([], ""));
    const res = await uploadPOST(new Request("http://x/api/upload", { method: "POST", body: fd }));
    expect(res.status).toBe(200);
    expect((await res.json()).errors[0]).toMatch(/^No file received/);
  });

  it("POST with a JSON body (not multipart) returns 200 JSON with ok:false", async () => {
    const res = await uploadPOST(
      new Request("http://x/api/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(false);
  });

  // Tests run without DATABASE_URL or Gmail settings, so a valid file stops at "not set up".
  it("POST with the real template and no email settings: 200, ok:false, nothing sent", async () => {
    const fd = new FormData();
    fd.set("file", new Blob([readFileSync("public/template.xlsx")]), "template.xlsx");
    const res = await uploadPOST(new Request("http://x/api/upload", { method: "POST", body: fd }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: false,
      event_id: "EV-01",
      emails_sent: 0,
      errors: ["Email sending isn't set up yet, so nothing was saved and no emails were sent."],
    });
  });

  it.each(["upload", "excel", "guest_list", "files"])("POST with the template under the form field '%s' is read too", async (field) => {
    const fd = new FormData();
    fd.set(field, new Blob([readFileSync("public/template.xlsx")]), "template.xlsx");
    const res = await uploadPOST(new Request("http://x/api/upload", { method: "POST", body: fd }));
    expect(res.status).toBe(200);
    expect((await res.json()).event_id).toBe("EV-01");
  });

  it("POST with the template as a raw binary body is read too", async () => {
    const res = await uploadPOST(
      new Request("http://x/api/upload", { method: "POST", body: readFileSync("public/template.xlsx") }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).event_id).toBe("EV-01");
  });

  it("POST with a bad workbook returns 200 ok:false with every problem and the readable event ID", async () => {
    const fd = new FormData();
    const buf = goodWorkbook({ guests: [GUEST_HEADERS], event: eventWith("host_email", "") });
    fd.set("file", new Blob([buf]), "bad.xlsx");
    const res = await uploadPOST(new Request("http://x/api/upload", { method: "POST", body: fd }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: false,
      event_id: "EV-01",
      emails_sent: 0,
      errors: [
        "The guest list has no guests.",
        "The event has no host email, so there is no one to report to.",
      ],
    });
  });

  it("GET returns 405 JSON", async () => {
    const res = uploadGET(new Request("http://x/api/upload"));
    expect(res.status).toBe(405);
    expect((await res.json()).ok).toBe(false);
  });

  it("a plain browser form submit gets a readable HTML page with escaped errors", async () => {
    const fd = new FormData();
    fd.set("file", new Blob(["<script>x</script>"]), "bad.xlsx");
    const res = await uploadPOST(
      new Request("http://x/api/upload", {
        method: "POST",
        headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
        body: fd,
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    const html = await res.text();
    expect(html).toContain("No emails were sent to guests.");
    expect(html).toContain("This file isn&#39;t a readable .xlsx.");
    expect(html).toContain('href="/"');
  });
});
