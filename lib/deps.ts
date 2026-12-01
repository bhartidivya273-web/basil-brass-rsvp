import { neonStore } from "./neonStore";
import { gmailApiMailer, type GmailConfig } from "./gmailApi";
import { gmailInbox } from "./gmailRead";
import { createGoogleAuth } from "./googleAuth";
import { geminiInterpreter, type Interpreter } from "./gemini";
import type { Store, TickStore } from "./store";
import type { Inbox } from "./gmailRead";
import type { Mailer } from "./types";

/** The Gmail OAuth settings, or null if any is missing. Values are trimmed (pasting adds stray spaces). */
export function gmailConfig(): GmailConfig | null {
  const user = (process.env.GMAIL_USER || "").trim();
  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
  const refreshToken = (process.env.GOOGLE_REFRESH_TOKEN || "").trim();
  return user && clientId && clientSecret && refreshToken ? { user, clientId, clientSecret, refreshToken } : null;
}

function databaseUrl(): string {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
}

/** Reads settings from environment variables. A missing setting gives null, never a crash. */
export function realDeps(): { store: Store | null; mailer: Mailer | null } {
  const dbUrl = databaseUrl();
  const gmail = gmailConfig();
  return {
    store: dbUrl ? neonStore(dbUrl) : null,
    mailer: gmail ? gmailApiMailer(gmail) : null,
  };
}

/** Everything the tick needs, sharing one Google sign-in for sending and reading. Null if a setting is missing. */
export function realTickDeps(): {
  store: TickStore;
  mailer: Mailer;
  inbox: Inbox;
  interpreter: Interpreter | null;
} | null {
  const dbUrl = databaseUrl();
  const gmail = gmailConfig();
  if (!dbUrl || !gmail) return null;
  const auth = createGoogleAuth(gmail);
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  return {
    store: neonStore(dbUrl),
    mailer: gmailApiMailer(gmail, { auth }),
    inbox: gmailInbox(gmail, { auth }),
    interpreter: apiKey ? geminiInterpreter({ apiKey, model: process.env.GEMINI_MODEL?.trim() }) : null,
  };
}

/** Which settings are present (true/false only, never values). */
export function configStatus() {
  return {
    database: Boolean(databaseUrl()),
    gmail: gmailConfig() !== null,
    gemini: Boolean(process.env.GEMINI_API_KEY),
    cron_secret: Boolean(process.env.CRON_SECRET),
  };
}
