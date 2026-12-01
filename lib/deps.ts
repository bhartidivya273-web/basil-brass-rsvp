import { neonStore } from "./neonStore";
import { gmailMailer } from "./mailer";
import type { Store } from "./store";
import type { Mailer } from "./types";

/** Reads settings from environment variables. A missing setting gives null, never a crash. */
export function realDeps(): { store: Store | null; mailer: Mailer | null } {
  const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
  const user = (process.env.GMAIL_USER || "").trim();
  const pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  return {
    store: dbUrl ? neonStore(dbUrl) : null,
    mailer: user && pass ? gmailMailer(user, pass) : null,
  };
}

/** Which settings are present (names only, never values). */
export function configStatus() {
  return {
    database: Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL),
    gmail: Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
    gemini: Boolean(process.env.GEMINI_API_KEY),
    cron_secret: Boolean(process.env.CRON_SECRET),
  };
}
