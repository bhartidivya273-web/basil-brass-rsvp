/** Where the quoted history of a reply starts, in the forms Gmail, Outlook and Apple Mail use. */
const QUOTE_STARTS = [
  /^On\b[^\n]*(?:\n[^\n]*)?\bwrote:\s*$/m, // Gmail / Apple Mail, header sometimes wrapped onto 2 lines
  /^-{2,}\s*Original Message\s*-{2,}\s*$/im, // Outlook
  /^_{10,}\s*$/m, // Outlook separator line
  /^From: [^\n]*\n(?:Sent|Date): /m, // Outlook header block
  /^-- ?$/m, // signature delimiter
];

const MAX_CHARS = 2000;

/** The guest's new words only: no quoted invitation, no '>' lines, no signature. */
export function extractNewText(body: string): string {
  let t = body.replace(/\r\n?/g, "\n");
  let cut = t.length;
  for (const re of QUOTE_STARTS) {
    const m = re.exec(t);
    if (m && m.index < cut) cut = m.index;
  }
  t = t.slice(0, cut);
  t = t
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return t.slice(0, MAX_CHARS);
}
