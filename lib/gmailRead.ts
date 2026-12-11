import { createGoogleAuth, describeGoogleFailure, type GoogleAuth, type GoogleAuthConfig } from "./googleAuth";
import { OUR_HEADER } from "./gmailApi";

/** Headers only: enough to decide whether a message is a guest's reply, without reading it. */
export type InboxMeta = {
  id: string;
  from: string;
  subject: string;
  receivedAt: Date;
  /** Sent by this system (carries our marker header). */
  ours: boolean;
  /** Message-IDs this message answers (In-Reply-To first, then References, newest first). */
  references: string[];
};
export type InboxMessage = InboxMeta & { text: string };

export interface Inbox {
  /** Ids of inbox messages received after `after`, at most `max`. */
  listSince(after: Date, max: number): Promise<string[]>;
  getMeta(id: string): Promise<InboxMeta>;
  getFull(id: string): Promise<InboxMessage>;
  /**
   * True if any thread holding one of these sent messages also holds a message we didn't send
   * (a guest's reply). Reads the threads directly, so a reply Gmail hasn't indexed for search yet
   * still counts.
   */
  threadsHaveReply?(sentIds: string[]): Promise<boolean>;
}

const API = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

type Part = {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number };
  parts?: Part[];
};
type GmailMessage = { id: string; internalDate?: string; payload?: Part };

const header = (p: Part | undefined, name: string) =>
  p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

function toMeta(m: GmailMessage): InboxMeta {
  return {
    id: m.id,
    from: header(m.payload, "From"),
    subject: header(m.payload, "Subject"),
    receivedAt: new Date(Number(m.internalDate ?? 0)),
    ours: header(m.payload, OUR_HEADER) !== "",
    references: parseReferences(header(m.payload, "In-Reply-To"), header(m.payload, "References")),
  };
}

/** "<a@x> <b@y>" headers → ["<a@x>", "<b@y>"], In-Reply-To first, References newest first, no repeats. */
export function parseReferences(inReplyTo: string, references: string): string[] {
  const ids = (h: string) => h.match(/<[^<>\s]+>/g) ?? [];
  return [...new Set([...ids(inReplyTo), ...ids(references).reverse()])];
}

const decode = (data: string) => Buffer.from(data, "base64url").toString("utf8");

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** The message body as plain text: first text/plain part, else text/html with tags removed. */
export function bodyText(payload: Part | undefined): string {
  const parts: Part[] = [];
  const walk = (p: Part | undefined) => {
    if (!p) return;
    parts.push(p);
    p.parts?.forEach(walk);
  };
  walk(payload);
  const usable = (p: Part) => !p.filename && p.body?.data;
  const plain = parts.find((p) => p.mimeType === "text/plain" && usable(p));
  if (plain) return decode(plain.body!.data!);
  const html = parts.find((p) => p.mimeType === "text/html" && usable(p));
  if (html) return htmlToText(decode(html.body!.data!));
  return "";
}

export function gmailInbox(
  cfg: GoogleAuthConfig,
  opts: { fetch?: typeof fetch; auth?: GoogleAuth } = {},
): Inbox {
  const doFetch = opts.fetch ?? fetch;
  const auth = opts.auth ?? createGoogleAuth(cfg, opts);

  async function get<T>(url: string): Promise<T> {
    let res = await doFetch(url, { headers: { Authorization: `Bearer ${await auth.accessToken()}` } });
    if (res.status === 401) {
      auth.invalidate();
      res = await doFetch(url, { headers: { Authorization: `Bearer ${await auth.accessToken()}` } });
    }
    if (!res.ok) throw new Error(`Gmail read failed (${res.status}): ${await describeGoogleFailure(res)}`);
    return (await res.json()) as T;
  }

  return {
    async listSince(after: Date, max: number) {
      const q = `in:inbox after:${Math.floor(after.getTime() / 1000)}`;
      const ids: string[] = [];
      let pageToken: string | undefined;
      do {
        const url = new URL(API);
        url.searchParams.set("q", q);
        url.searchParams.set("maxResults", String(Math.min(100, max - ids.length)));
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        const page = await get<{ messages?: { id: string }[]; nextPageToken?: string }>(url.toString());
        ids.push(...(page.messages ?? []).map((m) => m.id));
        pageToken = page.nextPageToken;
      } while (pageToken && ids.length < max);
      return ids.slice(0, max);
    },

    async getMeta(id: string) {
      const url = new URL(`${API}/${encodeURIComponent(id)}`);
      url.searchParams.set("format", "metadata");
      for (const h of ["From", "Subject", OUR_HEADER, "In-Reply-To", "References"]) {
        url.searchParams.append("metadataHeaders", h);
      }
      return toMeta(await get<GmailMessage>(url.toString()));
    },

    async getFull(id: string) {
      const url = new URL(`${API}/${encodeURIComponent(id)}`);
      url.searchParams.set("format", "full");
      const m = await get<GmailMessage>(url.toString());
      return { ...toMeta(m), text: bodyText(m.payload) };
    },

    async threadsHaveReply(sentIds: string[]) {
      const threads = new Set<string>();
      for (const id of sentIds) {
        const url = new URL(`${API}/${encodeURIComponent(id)}`);
        url.searchParams.set("format", "minimal");
        const m = await get<{ threadId?: string }>(url.toString());
        if (m.threadId) threads.add(m.threadId);
      }
      for (const t of threads) {
        const url = new URL(`${API.replace(/messages$/, "threads")}/${encodeURIComponent(t)}`);
        url.searchParams.set("format", "metadata");
        url.searchParams.append("metadataHeaders", OUR_HEADER);
        const thread = await get<{ messages?: GmailMessage[] }>(url.toString());
        if ((thread.messages ?? []).some((m) => header(m.payload, OUR_HEADER) === "")) return true;
      }
      return false;
    },
  };
}
