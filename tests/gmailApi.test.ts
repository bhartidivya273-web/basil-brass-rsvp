import { describe, it, expect } from "vitest";
import { buildRawMessage, gmailApiMailer, type GmailConfig } from "@/lib/gmailApi";

const cfg: GmailConfig = {
  user: "sender@example.com",
  clientId: "cid",
  clientSecret: "csecret",
  refreshToken: "rtoken",
};

type Call = { url: string; init: RequestInit };

/** A fake fetch: token endpoint and send endpoint, with scripted replies. */
function fakeFetch(opts: { tokenReplies?: Response[]; sendReplies?: Response[]; metaFails?: boolean } = {}) {
  const calls: Call[] = [];
  const tokenReplies = opts.tokenReplies ?? [];
  const sendReplies = opts.sendReplies ?? [];
  let tokenN = 0;
  let sendN = 0;
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init: init ?? {} });
    if (u === "https://oauth2.googleapis.com/token") {
      const r = tokenReplies[tokenN++] ?? json({ access_token: `at${tokenN}`, expires_in: 3600 });
      return r;
    }
    if (u === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") {
      return sendReplies[sendN++] ?? json({ id: `gmail-id-${sendN}` });
    }
    if (u.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/gmail-id-")) {
      if (opts.metaFails) return json({ error: { message: "nope" } }, 500);
      const id = u.split("/messages/")[1].split("?")[0];
      return json({ id, payload: { headers: [{ name: "Message-Id", value: ` <${id}@mail.gmail.com> ` }] } });
    }
    throw new Error(`unexpected url ${u}`);
  }) as typeof fetch;
  return { fn, calls };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const decodeRaw = (call: Call): string => {
  const body = JSON.parse(String(call.init.body)) as { raw: string };
  return Buffer.from(body.raw, "base64url").toString("utf8");
};
const headerOf = (mime: string, name: string): string | undefined =>
  mime.split("\r\n\r\n")[0].split("\r\n").find((l) => l.toLowerCase().startsWith(name.toLowerCase() + ":"))?.slice(name.length + 1).trim();

describe("buildRawMessage", () => {
  it("builds a plain-text UTF-8 message with the required headers and CRLF line ends", () => {
    const mime = buildRawMessage("sender@example.com", {
      to: "guest@example.com",
      subject: "[EV-01] Final headcount",
      text: "G001 | ATTENDING | 2\nG002 | DECLINED | 0",
    });
    expect(headerOf(mime, "From")).toBe('"Basil & Brass Events" <sender@example.com>');
    expect(headerOf(mime, "To")).toBe("guest@example.com");
    expect(headerOf(mime, "Subject")).toBe("[EV-01] Final headcount");
    expect(headerOf(mime, "MIME-Version")).toBe("1.0");
    expect(headerOf(mime, "Content-Type")).toBe("text/plain; charset=UTF-8");
    expect(headerOf(mime, "X-Basil-Brass")).toBe("1");
    const body = mime.split("\r\n\r\n")[1];
    expect(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8")).toBe(
      "G001 | ATTENDING | 2\nG002 | DECLINED | 0",
    );
  });

  it("encodes a non-ASCII subject so it survives, in words of at most 75 characters", () => {
    const subject = "[EV-01] You're invited: Café Diwali Gála — चलो, join us for the annual dinner. Will you join us?";
    const mime = buildRawMessage("sender@example.com", { to: "g@example.com", subject, text: "x" });
    const raw = mime.split("\r\n\r\n")[0];
    const subjectBlock = raw.slice(raw.indexOf("Subject:"));
    const words = subjectBlock.match(/=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/g) ?? [];
    expect(words.length).toBeGreaterThan(1);
    expect(words.every((w) => w.length <= 75)).toBe(true);
    const decoded = words.map((w) => Buffer.from(w.slice(10, -2), "base64").toString("utf8")).join("");
    expect(decoded).toBe(subject);
  });

  it("strips line breaks from the subject and recipient so headers can't be injected", () => {
    const mime = buildRawMessage("sender@example.com", {
      to: "a@example.com\r\nBcc: spy@example.com",
      subject: "Hello\r\nBcc: spy@example.com",
      text: "x",
    });
    expect(headerOf(mime, "Bcc")).toBeUndefined();
    expect(mime.split("\r\n\r\n")[0]).not.toMatch(/\r\nBcc:/i);
  });
});

describe("gmailApiMailer", () => {
  it("fetches an access token from the refresh token, then sends, and returns the Gmail message id", async () => {
    const { fn, calls } = fakeFetch();
    const mailer = gmailApiMailer(cfg, { fetch: fn });
    const res = await mailer.send({ to: "guest@example.com", subject: "[EV-01] Hi", text: "Hello" });
    expect(res).toEqual({ messageId: "gmail-id-1", rfcMessageId: "<gmail-id-1@mail.gmail.com>" });

    const [tokenCall, sendCall] = calls;
    const form = new URLSearchParams(String(tokenCall.init.body));
    expect(Object.fromEntries(form)).toEqual({
      grant_type: "refresh_token",
      client_id: "cid",
      client_secret: "csecret",
      refresh_token: "rtoken",
    });
    expect((sendCall.init.headers as Record<string, string>).Authorization).toBe("Bearer at1");
    expect(headerOf(decodeRaw(sendCall), "To")).toBe("guest@example.com");
  });

  it("still succeeds, with no Message-ID, if reading the sent message's header fails", async () => {
    const { fn } = fakeFetch({ metaFails: true });
    const res = await gmailApiMailer(cfg, { fetch: fn }).send({ to: "g@example.com", subject: "s", text: "t" });
    expect(res).toEqual({ messageId: "gmail-id-1", rfcMessageId: null });
  });

  it("reuses the access token for later sends and refreshes it after it expires", async () => {
    let now = 1_000_000;
    const { fn, calls } = fakeFetch();
    const mailer = gmailApiMailer(cfg, { fetch: fn, now: () => now });
    const m = { to: "g@example.com", subject: "s", text: "t" };
    await mailer.send(m);
    await mailer.send(m);
    expect(calls.filter((c) => c.url.includes("oauth2")).length).toBe(1);
    now += 3_600_000; // past expiry
    await mailer.send(m);
    expect(calls.filter((c) => c.url.includes("oauth2")).length).toBe(2);
  });

  it("on a 401 refreshes the token once and retries the send", async () => {
    const { fn, calls } = fakeFetch({ sendReplies: [json({ error: { message: "bad token" } }, 401), json({ id: "ok-2" })] });
    const res = await gmailApiMailer(cfg, { fetch: fn }).send({ to: "g@example.com", subject: "s", text: "t" });
    expect(res.messageId).toBe("ok-2");
    expect(calls.filter((c) => c.url.includes("oauth2")).length).toBe(2);
  });

  it("throws when Gmail rejects the send, without leaking secrets", async () => {
    const { fn } = fakeFetch({ sendReplies: [json({ error: { code: 400, message: "Invalid To header" } }, 400)] });
    const err = await gmailApiMailer(cfg, { fetch: fn })
      .send({ to: "guest@example.com", subject: "s", text: "t" })
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("400");
    expect((err as Error).message).toContain("Invalid To header");
    expect((err as Error).message).not.toMatch(/csecret|rtoken|at1/);
  });

  it("throws a clear error when the refresh token is rejected (invalid_grant)", async () => {
    const { fn } = fakeFetch({ tokenReplies: [json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400)] });
    const err = await gmailApiMailer(cfg, { fetch: fn })
      .send({ to: "g@example.com", subject: "s", text: "t" })
      .catch((e: Error) => e);
    expect((err as Error).message).toMatch(/invalid_grant/);
    expect((err as Error).message).not.toMatch(/csecret|rtoken/);
  });

  it("refuses to send to a recipient list or a blank address", async () => {
    const { fn, calls } = fakeFetch();
    const mailer = gmailApiMailer(cfg, { fetch: fn });
    await expect(mailer.send({ to: "a@example.com, b@example.com", subject: "s", text: "t" })).rejects.toThrow(/recipient/i);
    await expect(mailer.send({ to: "", subject: "s", text: "t" })).rejects.toThrow(/recipient/i);
    expect(calls).toEqual([]);
  });
});
