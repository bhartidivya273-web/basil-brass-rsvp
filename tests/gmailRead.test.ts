import { describe, it, expect } from "vitest";
import { bodyText, gmailInbox, parseReferences } from "@/lib/gmailRead";

const cfg = { clientId: "cid", clientSecret: "cs", refreshToken: "rt" };
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fake(routes: (url: URL) => Response | undefined) {
  const urls: URL[] = [];
  const fn = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    urls.push(url);
    if (url.host === "oauth2.googleapis.com") return json({ access_token: "at", expires_in: 3600 });
    const r = routes(url);
    if (!r) throw new Error(`unexpected ${url}`);
    return r;
  }) as typeof fetch;
  return { fn, urls };
}

describe("bodyText", () => {
  it("prefers the text/plain part inside nested multiparts", () => {
    const payload = {
      mimeType: "multipart/mixed",
      parts: [
        {
          mimeType: "multipart/alternative",
          parts: [
            { mimeType: "text/plain", body: { data: b64("Yes, two of us — veg") } },
            { mimeType: "text/html", body: { data: b64("<p>ignored</p>") } },
          ],
        },
        { mimeType: "text/plain", filename: "notes.txt", body: { data: b64("attachment") } },
      ],
    };
    expect(bodyText(payload)).toBe("Yes, two of us — veg");
  });

  it("falls back to HTML with tags removed, and to a single-part body", () => {
    expect(bodyText({ mimeType: "text/html", body: { data: b64("<div>No&nbsp;thanks</div><br>Bye") } })).toBe(
      "No thanks\n\nBye",
    );
    expect(bodyText({ mimeType: "text/plain", body: { data: b64("Maybe") } })).toBe("Maybe");
    expect(bodyText(undefined)).toBe("");
  });
});

describe("parseReferences", () => {
  it("puts In-Reply-To first, then References newest first, without repeats", () => {
    expect(parseReferences("<c@x>", "<a@x> <b@x> <c@x>")).toEqual(["<c@x>", "<b@x>", "<a@x>"]);
    expect(parseReferences("", "")).toEqual([]);
    expect(parseReferences("garbage", "")).toEqual([]);
  });
});

describe("gmailInbox", () => {
  it("threadsHaveReply: reads the threads of sent messages and spots a message we didn't send", async () => {
    const ours = { payload: { headers: [{ name: "X-Basil-Brass", value: "1" }] } };
    const guest = { payload: { headers: [] } };
    const threads: Record<string, unknown[]> = { t1: [ours], t2: [ours, guest] };
    const { fn, urls } = fake((u) => {
      const msg = u.pathname.match(/\/messages\/([^/]+)$/);
      if (msg) return json({ id: msg[1], threadId: msg[1] === "invite" ? "t1" : "t2" });
      const th = u.pathname.match(/\/threads\/([^/]+)$/);
      if (th) return json({ messages: threads[th[1]] });
    });
    const inbox = gmailInbox(cfg, { fetch: fn });
    expect(await inbox.threadsHaveReply!(["invite"])).toBe(false);
    expect(await inbox.threadsHaveReply!(["invite", "reminder"])).toBe(true);
    expect(urls.some((u) => u.pathname.endsWith("/threads/t2") && u.searchParams.get("format") === "metadata")).toBe(true);
  });

  it("lists inbox ids after a time, across pages, up to the cap", async () => {
    const { fn, urls } = fake((u) => {
      if (u.pathname.endsWith("/messages")) {
        return u.searchParams.get("pageToken")
          ? json({ messages: [{ id: "c" }] })
          : json({ messages: [{ id: "a" }, { id: "b" }], nextPageToken: "p2" });
      }
    });
    const ids = await gmailInbox(cfg, { fetch: fn }).listSince(new Date("2026-12-01T10:00:00Z"), 50);
    expect(ids).toEqual(["a", "b", "c"]);
    const list = urls.find((u) => u.pathname.endsWith("/messages"))!;
    expect(list.searchParams.get("q")).toBe("in:inbox after:1796119200");
  });

  it("reads headers only for metadata and flags our own mail", async () => {
    const { fn, urls } = fake(() =>
      json({
        id: "m1",
        internalDate: "1796119500000",
        payload: {
          headers: [
            { name: "From", value: "Neha <neha@example.com>" },
            { name: "Subject", value: "Re: [EV-01] You're invited" },
            { name: "X-Basil-Brass", value: "1" },
            { name: "In-Reply-To", value: "<b@mail.gmail.com>" },
            { name: "References", value: "<a@mail.gmail.com>\r\n <b@mail.gmail.com>" },
          ],
        },
      }),
    );
    const meta = await gmailInbox(cfg, { fetch: fn }).getMeta("m1");
    expect(meta).toEqual({
      id: "m1",
      from: "Neha <neha@example.com>",
      subject: "Re: [EV-01] You're invited",
      receivedAt: new Date(1796119500000),
      ours: true,
      references: ["<b@mail.gmail.com>", "<a@mail.gmail.com>"],
    });
    const u = urls.find((x) => x.pathname.endsWith("/m1"))!;
    expect(u.searchParams.get("format")).toBe("metadata");
    expect(u.searchParams.getAll("metadataHeaders")).toEqual(["From", "Subject", "X-Basil-Brass", "In-Reply-To", "References"]);
  });

  it("reads the full body for a matched reply", async () => {
    const { fn } = fake(() =>
      json({
        id: "m2",
        internalDate: "1796119500000",
        payload: {
          mimeType: "text/plain",
          headers: [{ name: "From", value: "a@example.com" }, { name: "Subject", value: "Re: hi" }],
          body: { data: b64("Count me in") },
        },
      }),
    );
    const m = await gmailInbox(cfg, { fetch: fn }).getFull("m2");
    expect(m).toMatchObject({ id: "m2", ours: false, text: "Count me in" });
  });

  it("throws a clear error when Gmail refuses", async () => {
    const { fn } = fake(() => json({ error: { message: "Insufficient Permission" } }, 403));
    await expect(gmailInbox(cfg, { fetch: fn }).getMeta("x")).rejects.toThrow(/403.*Insufficient Permission/);
  });
});
