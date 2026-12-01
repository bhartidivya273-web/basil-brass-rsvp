/**
 * Requests to be left alone, detected in code before Gemini is called (spec section 6.5).
 * Phrases, not single words, so "I'll stop by" is not an opt-out. A reply that is only "stop" is.
 */
const OPT_OUT = [
  /\bunsubscribe\b/,
  /\bstop\s+(?:e-?mailing|messaging|contacting|sending|writing)\b/,
  /\b(?:don'?t|do not|dont)\s+(?:e-?mail|contact|message|write to)\s+me\b/,
  /\bleave me alone\b/,
  /\bremove me\b/,
  /\bopt[\s-]?out\b/,
  /\btake me off\b/,
  /\bno more (?:e-?mails?|messages)\b/,
  /^\s*stop\W*$/,
];

export function isOptOut(text: string): boolean {
  const t = text.toLowerCase().replace(/[’‘]/g, "'");
  return OPT_OUT.some((re) => re.test(t));
}
