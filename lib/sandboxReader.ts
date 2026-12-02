/**
 * The sandbox reader: a rule-based STAND-IN for the AI that reads guest replies in the live app.
 * It exists so the sample event can be explored for free, offline, with no AI call and no email.
 * It is deliberately conservative: when the number of people or the intent is not clear it says
 * "unclear" rather than guessing. It returns the same raw shape the live AI returns, which is then
 * validated by normaliseInterpretation and ruled on by decide(), exactly like a live reply.
 */

export type Highlight = { start: number; end: number; kind: "attendance" | "party" | "dietary" | "unclear" | "optout" };

export type ReadResult = {
  raw: { intent: "accept" | "decline" | "unsubscribe" | "unclear"; plus_ones: number; guest_dietary: string[]; plus_one_dietary: string[][] };
  highlights: Highlight[];
  /** Plain-language notes about anything the reply did not make clear. */
  notes: string[];
};

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const toNum = (s: string): number | null => (/^\d+$/.test(s) ? Number(s) : (WORDS[s.toLowerCase()] ?? null));

const PERSON = "(?:wife|husband|partner|spouse|girlfriend|boyfriend|fianc[eé]e?|sister|brother|mother|father|mom|dad|son|daughter|kid|child|friend|colleague|assistant|boss|guest|cousin|aunt|uncle)";
const PERSON_RE = new RegExp(`\\b${PERSON}s?\\b`, "i");
const GROUPISH = /\b(family|friends|colleagues|guests|people|group|team|kids|children|parents)\b/i;

const UNCLEAR = /\b(maybe|not sure|unsure|let me check|i['’]ll see|might|depends|tentative|will confirm|can['’]t say|not certain)\b/i;
const DECLINE = /\b(can['’]?t|cannot|won['’]?t|unable|not able|not coming|regret|decline|sorry)\b/i;
const ACCEPT = /\b(bringing|yes|yeah|yep|count (?:me|us) in|will attend|i['’]ll attend|attend|coming|i can come|we can come|can come|definitely|confirm(?:ed)?|sure|looking forward)\b/i;
const STRONG_ACCEPT = /\b(yes|yeah|yep|count (?:me|us) in|i['’]ll attend|will attend|i can come|we can come|can come|definitely|coming)\b/i;

const DIETS: { re: RegExp; term: string }[] = [
  { re: /\b(?:nut|peanut|tree nut)s?\s*(?:allerg\w*)\b|\ballergic to (?:peanut|nut)s?\b|\bno nuts\b/i, term: "nut-allergy" },
  { re: /\bvegan\b/i, term: "vegan" },
  { re: /\bvegetarian\b|\bveg\b/i, term: "vegetarian" },
  { re: /\bjain\b/i, term: "jain" },
  { re: /\bgluten\b/i, term: "gluten-free" },
  { re: /\bdairy|lactose\b/i, term: "dairy-free" },
  { re: /\bhalal\b/i, term: "halal" },
  { re: /\bno beef\b/i, term: "no-beef" },
  { re: /\bno pork\b/i, term: "no-pork" },
  { re: /\beggless\b/i, term: "eggless" },
];

function firstMatch(re: RegExp, text: string): { start: number; end: number } | null {
  const m = re.exec(text);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

/** How many people the guest brings, from the words used. Null means the number is not clear. */
function companions(text: string): { n: number | null; names: string[]; span: { start: number; end: number } | null } {
  // "we'll be four", "party of 4", "four of us"
  let m = /\b(?:we(?:['’]ll| will) be|there will be|party of|group of|total of|we are|we['’]re)\s+(\w+)(?:\s+of us)?\b/i.exec(text);
  if (m) {
    const n = toNum(m[1]);
    if (n !== null && n >= 1) return { n: n - 1, names: [], span: { start: m.index, end: m.index + m[0].length } };
  }
  m = /\b(\w+) of us (?:will be |are |will )?(?:coming|attending|there)\b/i.exec(text);
  if (m) {
    const n = toNum(m[1]);
    if (n !== null && n >= 1) return { n: n - 1, names: [], span: { start: m.index, end: m.index + m[0].length } };
  }
  m = /(?:\bplus\s+(\w+)\b|\+\s*(\d+))/i.exec(text);
  if (m) {
    const n = toNum(m[1] ?? m[2]);
    if (n !== null) return { n, names: [], span: { start: m.index, end: m.index + m[0].length } };
  }
  // "with my wife", "bringing two colleagues", "with my sister and my mother"
  m = /\b(?:with|bringing|bring|along with|plus)\s+([^.!?;]*)/i.exec(text);
  if (m) {
    const phrase = m[1].split(/\b(?:who|he|she|they|i am|i['’]m|he['’]s|she['’]s)\b/i)[0];
    const items = phrase.split(/,|\band\b|&/i).map((s) => s.trim()).filter(Boolean);
    let n = 0;
    const names: string[] = [];
    let unclear = false;
    for (const item of items) {
      const counted = new RegExp(`^(?:my\\s+)?(\\w+)\\s+${PERSON}s?\\b`, "i").exec(item);
      const num = counted ? toNum(counted[1]) : null;
      const noun = PERSON_RE.exec(item);
      if (num !== null && noun) {
        n += num;
        for (let k = 0; k < num; k++) names.push(noun[0].toLowerCase().replace(/s$/, ""));
      } else if (noun) {
        n += 1;
        names.push(noun[0].toLowerCase());
      } else if (GROUPISH.test(item) || /\b(some|a few|several|a couple)\b/i.test(item)) {
        unclear = true;
      }
    }
    const span = { start: m.index, end: m.index + m[0].length - (m[1].length - phrase.length) };
    if (unclear) return { n: null, names, span };
    if (n > 0) return { n, names, span };
  }
  // "my wife and I will attend"
  m = new RegExp(`\\bmy\\s+(${PERSON})\\s+and\\s+i\\b`, "i").exec(text);
  if (m) return { n: 1, names: [m[1].toLowerCase()], span: { start: m.index, end: m.index + m[0].length } };
  return { n: 0, names: [], span: null };
}

type Who = "guest" | "all" | { companion: number } | { first: number } | "unknown";

/** Which seats a clause's dietary words belong to. */
function whoFor(clause: string, names: string[], prev: Who): Who {
  const c = clause.toLowerCase();
  if (/\b(all|both) of us\b|\bwe(?: are|['’]re)\b|\bus\b.*\ball\b/.test(c)) return "all";
  const countOfUs = /\b(\w+) of us\b/.exec(c);
  if (countOfUs) {
    const n = toNum(countOfUs[1]);
    if (n === 1) return "unknown";
    if (n && n > 1) return { first: n };
  }
  for (let i = 0; i < names.length; i++) {
    if (new RegExp(`\\b${names[i]}s?\\b`).test(c)) return { companion: i };
  }
  if (/\b(she|he|her|his|they|them|partner|spouse)\b/.test(c) && !/\b(i am|i['’]m|for me|me)\b/.test(c)) return { companion: 0 };
  if (/\b(i am|i['’]m|i eat|for me|\bme\b|myself|my diet)\b/.test(c) || /\bi\b/.test(c)) return "guest";
  return prev === "unknown" ? "guest" : prev;
}

export function readReply(text: string): ReadResult {
  const highlights: Highlight[] = [];
  const notes: string[] = [];
  const empty = (intent: ReadResult["raw"]["intent"]): ReadResult => ({ raw: { intent, plus_ones: 0, guest_dietary: [], plus_one_dietary: [] }, highlights, notes });

  const strong = STRONG_ACCEPT.test(text);
  const unclear = UNCLEAR.test(text) && !strong;
  const decline = DECLINE.test(text) && !strong;

  if (unclear) {
    const h = firstMatch(UNCLEAR, text);
    if (h) highlights.push({ ...h, kind: "unclear" });
    notes.push("The guest did not say yes or no.");
    return empty("unclear");
  }
  if (decline) {
    const h = firstMatch(/\b(can['’]?t|cannot|won['’]?t be able|won['’]?t|unable|not able|not coming|regret|decline)\b/i, text) ?? firstMatch(DECLINE, text);
    if (h) highlights.push({ ...h, kind: "attendance" });
    return empty("decline");
  }
  if (!ACCEPT.test(text)) {
    notes.push("The reply did not clearly say whether the guest is coming.");
    return empty("unclear");
  }

  const att = firstMatch(STRONG_ACCEPT, text) ?? firstMatch(ACCEPT, text);
  if (att) highlights.push({ ...att, kind: "attendance" });

  const comp = companions(text);
  if (comp.n === null) {
    notes.push("The guest mentioned bringing people but not how many.");
    if (comp.span) highlights.push({ ...comp.span, kind: "party" });
    return { raw: { intent: "unclear", plus_ones: 0, guest_dietary: [], plus_one_dietary: [] }, highlights, notes };
  }
  if (comp.span && comp.n > 0) highlights.push({ ...comp.span, kind: "party" });

  const plusOnes = comp.n;
  const guestDiet = new Set<string>();
  const plusDiet: Set<string>[] = Array.from({ length: plusOnes }, () => new Set<string>());

  let prev: Who = "guest";
  const clauses = text.split(/(?<=[.!?])\s+|,\s*|\s+but\s+|\s+and\s+(?=(?:she|he|they)\b)/i);
  let offset = 0;
  for (const clause of clauses) {
    const at = text.indexOf(clause, offset);
    offset = at >= 0 ? at + clause.length : offset;
    const found = DIETS.filter((d) => d.re.test(clause));
    if (found.length === 0) {
      prev = whoFor(clause, comp.names, prev);
      continue;
    }
    const who = whoFor(clause, comp.names, prev);
    prev = who;
    for (const d of found) {
      const hit = d.re.exec(clause);
      if (hit && at >= 0) highlights.push({ start: at + hit.index, end: at + hit.index + hit[0].length, kind: "dietary" });
      if (who === "all") {
        guestDiet.add(d.term);
        plusDiet.forEach((s) => s.add(d.term));
      } else if (who === "guest") guestDiet.add(d.term);
      else if (who === "unknown") {
        guestDiet.add(d.term);
        notes.push("The reply did not say who has the dietary need, so it is recorded against the guest.");
      } else if ("first" in who) {
        guestDiet.add(d.term);
        for (let i = 0; i < who.first - 1 && i < plusDiet.length; i++) plusDiet[i].add(d.term);
      } else if (who.companion < plusDiet.length) plusDiet[who.companion].add(d.term);
      else guestDiet.add(d.term);
    }
  }

  return {
    raw: { intent: "accept", plus_ones: plusOnes, guest_dietary: [...guestDiet], plus_one_dietary: plusDiet.map((s) => [...s]) },
    highlights: highlights.sort((a, b) => a.start - b.start),
    notes,
  };
}
