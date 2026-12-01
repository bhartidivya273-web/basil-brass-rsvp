import type { Mailer, OutgoingEmail } from "./types";
import { createGoogleAuth, describeGoogleFailure, type GoogleAuth } from "./googleAuth";

/**
 * Sends plain-text email through the Gmail API using an OAuth refresh token,
 * as the school Google account. No SMTP, no IMAP, no app password.
 * Needs the scope https://www.googleapis.com/auth/gmail.send on the refresh token.
 */
export type GmailConfig = {
  /** The sending address (the account that authorised the OAuth client). */
  user: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

type Options = { fetch?: typeof fetch; now?: () => number; auth?: GoogleAuth };

const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const FROM_NAME = "Basil & Brass Events";
export const OUR_HEADER = "X-Basil-Brass";
/** One address only: no lists, no names, no angle brackets. */
const SINGLE_ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/;
/** 45 bytes of UTF-8 become 60 base64 characters; with "=?UTF-8?B?" and "?=" that is 72 (limit 75). */
const MAX_WORD_BYTES = 45;

const noBreaks = (s: string) => s.replace(/[\r\n]+/g, " ");

/** An RFC 2047 header value: plain if ASCII, otherwise base64 "encoded words" folded onto lines. */
function encodeHeader(value: string): string {
  const v = noBreaks(value);
  if (/^[\x20-\x7e]*$/.test(v)) return v;
  const words: string[] = [];
  let chunk = "";
  for (const ch of Array.from(v)) {
    if (Buffer.byteLength(chunk + ch, "utf8") > MAX_WORD_BYTES) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join("\r\n ");
}

/** The full RFC 5322 message, as text with CRLF line endings. */
export function buildRawMessage(from: string, m: OutgoingEmail): string {
  const body = Buffer.from(m.text, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n").trimEnd();
  return [
    `From: "${FROM_NAME}" <${noBreaks(from)}>`,
    `To: ${noBreaks(m.to).trim()}`,
    `Subject: ${encodeHeader(m.subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    // Marks our own mail, so the inbox reader never mistakes it for a guest's reply.
    `${OUR_HEADER}: 1`,
    "",
    body,
  ].join("\r\n");
}

export function gmailApiMailer(cfg: GmailConfig, opts: Options = {}): Mailer {
  const doFetch = opts.fetch ?? fetch;
  const auth = opts.auth ?? createGoogleAuth(cfg, opts);

  /** The Message-ID header Gmail gave the sent email, so replies can be matched to it. Null on failure. */
  async function readMessageIdHeader(id: string): Promise<string | null> {
    try {
      const url = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Message-ID`;
      const res = await doFetch(url, { headers: { Authorization: `Bearer ${await auth.accessToken()}` } });
      if (!res.ok) return null;
      const m = (await res.json()) as { payload?: { headers?: { name: string; value: string }[] } };
      const h = m.payload?.headers?.find((x) => x.name.toLowerCase() === "message-id")?.value?.trim();
      return h || null;
    } catch {
      return null;
    }
  }

  async function post(raw: string, token: string): Promise<Response> {
    return doFetch(SEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw }),
    });
  }

  return {
    async send(m: OutgoingEmail) {
      const to = noBreaks(m.to).trim();
      if (!SINGLE_ADDRESS.test(to)) throw new Error(`Invalid recipient address: ${JSON.stringify(to)}`);

      const raw = Buffer.from(buildRawMessage(cfg.user, { ...m, to }), "utf8").toString("base64url");
      let res = await post(raw, await auth.accessToken());
      if (res.status === 401) {
        auth.invalidate(); // the token was revoked early: get a fresh one and try once more
        res = await post(raw, await auth.accessToken());
      }
      if (!res.ok) throw new Error(`Gmail send failed (${res.status}): ${await describeGoogleFailure(res)}`);
      const j = (await res.json()) as { id?: string };
      if (!j.id) throw new Error("Gmail send failed: no message id returned");
      return { messageId: j.id, rfcMessageId: await readMessageIdHeader(j.id) };
    },
  };
}
