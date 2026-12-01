import nodemailer from "nodemailer";
import type { Mailer, OutgoingEmail } from "./types";

/**
 * Gmail over SMTP with an app password. Plain text only.
 * Pooled, so several invitations reuse a few connections (kind to Gmail's limits).
 */
export function gmailMailer(user: string, appPassword: string): Mailer {
  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass: appPassword },
    pool: true,
    maxConnections: 3,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

  return {
    async send(m: OutgoingEmail) {
      const info = await transport.sendMail({
        from: { name: "Basil & Brass Events", address: user },
        to: m.to,
        subject: m.subject,
        text: m.text,
      });
      if (info.rejected && info.rejected.length > 0) {
        throw new Error(`Recipient rejected: ${m.to}`);
      }
      return { messageId: info.messageId };
    },
  };
}
