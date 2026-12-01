import { neonStore } from "./neonStore";
import { gmailApiMailer, type GmailConfig } from "./gmailApi";
import type { Store } from "./store";
import type { Mailer } from "./types";

/** The Gmail OAuth settings, or null if any is missing. Values are trimmed (pasting adds stray spaces). */
export function gmailConfig(): GmailConfig | null {
  const user = (process.env.GMAIL_USER || "").trim();
  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
  const refreshToken = (process.env.GOOGLE_REFRESH_TOKEN || "").trim();
  return user && clientId && clientSecret && refreshToken ? { user, clientId, clientSecret, refreshToken } : null;
}

/** Reads settings from environment variables. A missing setting gives null, never a crash. */
export function realDeps(): { store: Store | null; mailer: Mailer | null } {
  const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
  const gmail = gmailConfig();
  return {
    store: dbUrl ? neonStore(dbUrl) : null,
    mailer: gmail ? gmailApiMailer(gmail) : null,
  };
}

/** Which settings are present (true/false only, never values). */
export function configStatus() {
  return {
    database: Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL),
    gmail: gmailConfig() !== null,
    gemini: Boolean(process.env.GEMINI_API_KEY),
    cron_secret: Boolean(process.env.CRON_SECRET),
  };
}
