/** The JSON every /api/upload response returns, success or failure. */
export type UploadResult = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  event_id: string | null;
  guests: number;
  emails_sent: number;
};

export type OutgoingEmail = { to: string; subject: string; text: string };

/** Sends one plain-text email. Resolves only if the mail server accepted it. */
export interface Mailer {
  /**
   * `messageId` is the mail provider's id. `rfcMessageId` is the email's Message-ID header
   * (e.g. "<abc@mail.gmail.com>"), which a reply quotes in In-Reply-To / References; null if unknown.
   */
  send(m: OutgoingEmail): Promise<{ messageId: string; rfcMessageId?: string | null }>;
}
