/**
 * Layer 2: map the ATTENDING parties onto the physical chairs of a venue.
 *
 * Attendance (who is attending, with how many seats) is already decided by lib/allocate.ts and
 * lib/close.ts: VIP parties first, then reply time, whole parties only, never over capacity. This
 * module never changes that decision. Planned seats in the venue are the host's PREFERENCES, so
 * a physical preference can never remove someone from the list. If a party cannot sit together at
 * one table, it is reported as a placement exception; it is never split silently.
 *
 * Rules
 *  1. Chairs per table come from venue.seats rows for that table (seat_id, seat_number). Any
 *     chair number 1..capacity without a row is synthesised as `${table_id}-S${nn}` (nn zero
 *     padded to 2). Table capacity comes from venue.tables; rows numbered above it are ignored,
 *     so a table never holds more people than its capacity.
 *  2. A party's members always share ONE table. The party -> table assignment is chosen with a
 *     lexicographic objective:
 *       (a) fewest parties that cannot be placed (exceptions);
 *       (b) most parties at their host-preferred table (preferred_table_id when it names a real
 *           table, otherwise the table where the host planned seats for that guest);
 *       (c) most party members exactly on their planned seat;
 *       (d) adjacent chairs: a contiguous run of free seat numbers (circular for round and oval
 *           tables), applied when chairs are handed out inside a table;
 *       (e) ties: the first optimum in a fixed search order (a party's preferred table, then
 *           tables in venue.tables order; parties by size descending, then input order).
 *     Terms (a) to (c) are additive per party, so the assignment is a bounded branch-and-bound
 *     search (with a free-seat upper bound and symmetry pruning of identical empty tables), which
 *     finds packings such as 3+2+1 and 4+2 on two six-seat tables even when preferences conflict.
 *     After `nodeLimit` search nodes (default 200,000) the search stops and the better of the best
 *     plan found so far and a greedy first-fit-decreasing plan is used. Either way the result is
 *     deterministic: no randomness, no clocks, no object-key ordering.
 *  3. Inside a table (assignment now fixed): first every member whose planned seat is at that
 *     table takes it (planned seats are disjoint, so no one's claim is lost to someone else's);
 *     then the other members are placed party by party (largest remaining first, input order on
 *     ties) on the best-fitting contiguous run of free chairs, or, when the party already holds
 *     planned chairs, on the free chairs nearest to them. Planned seats of guests who are not
 *     attending are just free chairs: the host's preference is released.
 *  4. No tables at all: every party gets the exception reason "no_tables".
 *  5. `tables` satisfies occupied + vacant = capacity and occupied = placements at that table;
 *     total placements never exceed total capacity. Output arrays keep the input order of
 *     `parties` (placements by party then member_index; exceptions by party).
 */

import type { Venue, VenueTable } from "./venue";

export type SeatingParty = {
  guest_id: string;
  name: string;
  vip: boolean;
  /** Seats this attending party holds (1 + plus-ones). */
  size: number;
  preferred_table_id: string | null;
};

export type Placement = {
  guest_id: string;
  member_index: number; // 0 = the invited guest
  seat_id: string;
  table_id: string;
  seat_number: number;
  /** why this chair: the host planned exactly this seat, the host's preferred table, or the best remaining fit */
  source: "planned" | "preferred_table" | "best_fit";
};

export type PlacementException = {
  guest_id: string;
  size: number;
  reason: "no_table_with_room" | "no_tables";
  detail: string;
};

export type SeatingPlan = {
  placements: Placement[];
  exceptions: PlacementException[];
  /** per table: capacity, seats used, seats free */
  tables: { table_id: string; capacity: number; occupied: number; vacant: number }[];
  /** every chair in the venue with who sits there (null = vacant), sorted by table then seat_number */
  chairs: {
    seat_id: string;
    table_id: string;
    seat_number: number;
    guest_id: string | null;
    member_index: number | null;
  }[];
};

const DEFAULT_NODE_LIMIT = 200_000;

type Chair = { seat_id: string; seat_number: number };

type TableInfo = {
  table_id: string;
  label: string;
  capacity: number;
  circular: boolean;
  chairs: Chair[]; // ascending seat_number, length === capacity
  posBySeatId: Map<string, number>;
};

type PartyInfo = {
  src: SeatingParty;
  size: number;
  /** table index of the host's preferred table, or -1 */
  prefTable: number;
  /** planned[t] = member_index -> chair position at table t */
  planned: Map<number, number>[];
  plannedCount: number[];
};

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function buildTables(venue: Venue): TableInfo[] {
  const out: TableInfo[] = [];
  const seen = new Set<string>();
  for (const t of venue.tables ?? ([] as VenueTable[])) {
    if (seen.has(t.table_id)) continue;
    seen.add(t.table_id);
    const capacity = Math.max(0, Math.floor(Number.isFinite(t.capacity) ? t.capacity : 0));
    const rows = new Map<number, string>();
    for (const s of venue.seats ?? []) {
      if (s.table_id !== t.table_id) continue;
      if (!Number.isInteger(s.seat_number) || s.seat_number < 1 || s.seat_number > capacity) continue;
      if (!rows.has(s.seat_number)) rows.set(s.seat_number, s.seat_id);
    }
    const chairs: Chair[] = [];
    for (let n = 1; n <= capacity; n++) {
      chairs.push({ seat_id: rows.get(n) ?? `${t.table_id}-S${pad2(n)}`, seat_number: n });
    }
    const posBySeatId = new Map<string, number>();
    chairs.forEach((c, i) => posBySeatId.set(c.seat_id, i));
    out.push({
      table_id: t.table_id,
      label: t.table_label || t.table_id,
      capacity,
      circular: t.shape === "round" || t.shape === "oval",
      chairs,
      posBySeatId,
    });
  }
  return out;
}

function buildParties(parties: SeatingParty[], venue: Venue, tables: TableInfo[]): PartyInfo[] {
  const tableIndex = new Map(tables.map((t, i) => [t.table_id, i]));
  // planned seats by guest id
  const plannedByGuest = new Map<string, { table: number; pos: number; member: number }[]>();
  for (const s of venue.seats ?? []) {
    if (!s.planned_guest_id) continue;
    const ti = tableIndex.get(s.table_id);
    if (ti === undefined) continue;
    const pos = tables[ti].posBySeatId.get(s.seat_id);
    if (pos === undefined) continue;
    const list = plannedByGuest.get(s.planned_guest_id) ?? [];
    list.push({ table: ti, pos, member: s.party_member_index ?? 0 });
    plannedByGuest.set(s.planned_guest_id, list);
  }
  return parties.map((p): PartyInfo => {
    const size = Math.max(1, Math.floor(Number.isFinite(p.size) ? p.size : 1));
    const planned: Map<number, number>[] = tables.map(() => new Map());
    const used = new Set<string>();
    const rows = [...(plannedByGuest.get(p.guest_id) ?? [])].sort((a, b) => a.member - b.member || a.table - b.table || a.pos - b.pos);
    for (const r of rows) {
      if (r.member < 0 || r.member >= size) continue; // planned for someone who is not coming
      const key = `${r.table}:${r.member}`;
      if (used.has(key)) continue;
      used.add(key);
      planned[r.table].set(r.member, r.pos);
    }
    const plannedCount = planned.map((m) => m.size);
    let prefTable = p.preferred_table_id !== null ? (tableIndex.get(p.preferred_table_id) ?? -1) : -1;
    if (prefTable < 0) {
      let best = 0;
      for (let t = 0; t < tables.length; t++) {
        if (plannedCount[t] > best) {
          best = plannedCount[t];
          prefTable = t;
        }
      }
    }
    return { src: p, size, prefTable, planned, plannedCount };
  });
}

type Score = [number, number, number]; // placed, preferred-table parties, planned-seat members

function cmpScore(a: Score, b: Score): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function scoreOf(infos: PartyInfo[], assign: number[]): Score {
  let placed = 0;
  let pref = 0;
  let planned = 0;
  assign.forEach((t, i) => {
    if (t < 0) return;
    placed++;
    if (t === infos[i].prefTable) pref++;
    planned += infos[i].plannedCount[t];
  });
  return [placed, pref, planned];
}

/** Greedy first-fit-decreasing fallback: preferred table, else most planned seats, else tightest fit. */
function greedyAssign(infos: PartyInfo[], tables: TableInfo[], order: number[]): number[] {
  const free = tables.map((t) => t.capacity);
  const assign = infos.map(() => -1);
  for (const i of order) {
    const p = infos[i];
    let chosen = -1;
    if (p.prefTable >= 0 && free[p.prefTable] >= p.size) chosen = p.prefTable;
    if (chosen < 0) {
      for (let t = 0; t < tables.length; t++) {
        if (free[t] < p.size) continue;
        if (
          chosen < 0 ||
          p.plannedCount[t] > p.plannedCount[chosen] ||
          (p.plannedCount[t] === p.plannedCount[chosen] && free[t] < free[chosen])
        ) {
          chosen = t;
        }
      }
    }
    if (chosen >= 0) {
      assign[i] = chosen;
      free[chosen] -= p.size;
    }
  }
  return assign;
}

function searchAssign(
  infos: PartyInfo[],
  tables: TableInfo[],
  order: number[],
  nodeLimit: number,
): { best: number[] | null; aborted: boolean } {
  const n = order.length;
  const sizes = order.map((i) => infos[i].size); // descending
  const prefSuffix = new Array<number>(n + 1).fill(0);
  const plannedSuffix = new Array<number>(n + 1).fill(0);
  for (let k = n - 1; k >= 0; k--) {
    const p = infos[order[k]];
    prefSuffix[k] = prefSuffix[k + 1] + (p.prefTable >= 0 ? 1 : 0);
    plannedSuffix[k] = plannedSuffix[k + 1] + Math.max(0, ...p.plannedCount);
  }
  // A table is "neutral" if nobody prefers it or planned a seat there: neutral tables with the
  // same free count are interchangeable, so only the first is tried.
  const neutral = tables.map((_, t) => !infos.some((p) => p.prefTable === t || p.plannedCount[t] > 0));

  const free = tables.map((t) => t.capacity);
  const cur = new Array<number>(n).fill(-1); // by sorted position
  let best: number[] | null = null;
  let bestScore: Score = [-1, -1, -1];
  let nodes = 0;
  let aborted = false;

  const dfs = (k: number, placed: number, pref: number, planned: number, totalFree: number): void => {
    if (aborted) return;
    if (++nodes > nodeLimit) {
      aborted = true;
      return;
    }
    if (k === n) {
      const s: Score = [placed, pref, planned];
      if (cmpScore(s, bestScore) > 0) {
        bestScore = s;
        best = cur.slice();
      }
      return;
    }
    // Upper bound: the smallest remaining parties that fit the free seats, and every remaining
    // preference / planned seat being honoured.
    let m = 0;
    let sum = 0;
    while (m < n - k && sum + sizes[n - 1 - m] <= totalFree) {
      sum += sizes[n - 1 - m];
      m++;
    }
    if (cmpScore([placed + m, pref + prefSuffix[k], planned + plannedSuffix[k]], bestScore) <= 0) return;

    const p = infos[order[k]];
    const cands: number[] = [];
    const triedNeutralFree = new Set<number>();
    for (let t = 0; t < tables.length; t++) {
      if (free[t] < p.size) continue;
      if (neutral[t]) {
        if (triedNeutralFree.has(free[t])) continue;
        triedNeutralFree.add(free[t]);
      }
      cands.push(t);
    }
    cands.sort(
      (a, b) =>
        Number(b === p.prefTable) - Number(a === p.prefTable) || p.plannedCount[b] - p.plannedCount[a] || a - b,
    );
    for (const t of cands) {
      cur[k] = t;
      free[t] -= p.size;
      dfs(k + 1, placed + 1, pref + (t === p.prefTable ? 1 : 0), planned + p.plannedCount[t], totalFree - p.size);
      free[t] += p.size;
      cur[k] = -1;
      if (aborted) return;
    }
    dfs(k + 1, placed, pref, planned, totalFree);
  };

  dfs(0, 0, 0, 0, free.reduce((a, b) => a + b, 0));
  if (!best) return { best: null, aborted };
  const out = infos.map(() => -1);
  (best as number[]).forEach((t, k) => (out[order[k]] = t));
  return { best: out, aborted };
}

type Seated = { party: number; member: number } | null;

function dist(table: TableInfo, a: number, b: number): number {
  const d = Math.abs(a - b);
  return table.circular ? Math.min(d, table.capacity - d) : d;
}

/** Hand out the chairs of one table to the parties assigned to it. */
function fillTable(table: TableInfo, partyIdx: number[], infos: PartyInfo[], tableIdx: number): Seated[] {
  const n = table.capacity;
  const occ: Seated[] = new Array<Seated>(n).fill(null);
  const mine = new Map<number, number[]>(); // party -> positions held
  const missing = new Map<number, number[]>(); // party -> member indices still to place

  for (const pi of partyIdx) {
    const p = infos[pi];
    const held: number[] = [];
    const todo: number[] = [];
    for (let m = 0; m < p.size; m++) {
      const pos = p.planned[tableIdx].get(m);
      if (pos !== undefined && occ[pos] === null) {
        occ[pos] = { party: pi, member: m };
        held.push(pos);
      } else todo.push(m);
    }
    mine.set(pi, held);
    missing.set(pi, todo);
  }

  const freeRuns = (): { start: number; len: number }[] => {
    const runs: { start: number; len: number }[] = [];
    if (occ.every((x) => x === null)) return n > 0 ? [{ start: 0, len: n }] : [];
    // start each run right after an occupied chair, so wrapped runs are one run on circular tables
    for (let i = 0; i < n; i++) {
      const prevOcc = i === 0 ? (table.circular ? occ[n - 1] !== null : true) : occ[i - 1] !== null;
      if (occ[i] !== null || !prevOcc) continue;
      let len = 0;
      while (len < n && occ[(i + len) % n] === null && (table.circular || i + len < n)) len++;
      runs.push({ start: i, len });
    }
    return runs;
  };

  const order = [...partyIdx].sort(
    (a, b) => missing.get(b)!.length - missing.get(a)!.length || a - b,
  );
  for (const pi of order) {
    const todo = missing.get(pi)!;
    if (todo.length === 0) continue;
    const held = mine.get(pi)!;
    let chosen: number[] = [];
    if (held.length === 0) {
      const runs = freeRuns();
      const fit = runs.filter((r) => r.len >= todo.length).sort((a, b) => a.len - b.len || a.start - b.start)[0];
      if (fit) {
        for (let j = 0; j < todo.length; j++) chosen.push((fit.start + j) % n);
      } else {
        // No run is long enough: start in the longest run, then take the nearest free chairs.
        const longest = [...runs].sort((a, b) => b.len - a.len || a.start - b.start)[0];
        chosen = [longest.start];
        occ[longest.start] = { party: pi, member: -1 }; // provisional, so it is not picked twice
        while (chosen.length < todo.length) {
          const next = nearestFree(table, occ, chosen);
          chosen.push(next);
          occ[next] = { party: pi, member: -1 };
        }
        for (const c of chosen) occ[c] = null;
        chosen.sort((a, b) => a - b);
      }
    } else {
      const anchors = [...held];
      chosen = [];
      while (chosen.length < todo.length) {
        const next = nearestFree(table, occ, [...anchors, ...chosen]);
        chosen.push(next);
        occ[next] = { party: pi, member: -1 }; // provisional, so it is not picked twice
      }
      for (const c of chosen) occ[c] = null;
      chosen.sort((a, b) => a - b);
    }
    chosen.forEach((pos, j) => {
      occ[pos] = { party: pi, member: todo[j] };
    });
  }
  return occ;
}

/** The free chair nearest to any of `from` (lowest position on ties). */
function nearestFree(table: TableInfo, occ: Seated[], from: number[]): number {
  let bestPos = -1;
  let bestD = Infinity;
  for (let i = 0; i < occ.length; i++) {
    if (occ[i] !== null) continue;
    let d = Infinity;
    for (const f of from) d = Math.min(d, dist(table, i, f));
    if (d < bestD) {
      bestD = d;
      bestPos = i;
    }
  }
  return bestPos;
}

export function placeParties(parties: SeatingParty[], venue: Venue, opts?: { nodeLimit?: number }): SeatingPlan {
  const tables = buildTables(venue);
  const infos = buildParties(parties, venue, tables);
  const nodeLimit = Math.max(1, Math.floor(opts?.nodeLimit ?? DEFAULT_NODE_LIMIT));

  let assign: number[] = infos.map(() => -1);
  if (tables.length > 0 && infos.length > 0) {
    const order = infos.map((_, i) => i).sort((a, b) => infos[b].size - infos[a].size || a - b);
    const { best, aborted } = searchAssign(infos, tables, order, nodeLimit);
    if (!aborted && best) assign = best;
    else {
      const greedy = greedyAssign(infos, tables, order);
      assign = best && cmpScore(scoreOf(infos, best), scoreOf(infos, greedy)) > 0 ? best : greedy;
    }
  }

  // chair assignment per table
  const occByTable: Seated[][] = tables.map((table, t) => {
    const idx = infos.map((_, i) => i).filter((i) => assign[i] === t);
    return fillTable(table, idx, infos, t);
  });

  const placementsByParty: Placement[][] = infos.map(() => []);
  tables.forEach((table, t) => {
    occByTable[t].forEach((s, pos) => {
      if (!s) return;
      const p = infos[s.party];
      const chair = table.chairs[pos];
      const planned = p.planned[t].get(s.member) === pos;
      placementsByParty[s.party].push({
        guest_id: p.src.guest_id,
        member_index: s.member,
        seat_id: chair.seat_id,
        table_id: table.table_id,
        seat_number: chair.seat_number,
        source: planned ? "planned" : t === p.prefTable ? "preferred_table" : "best_fit",
      });
    });
  });
  const placements = placementsByParty.flatMap((list) => list.sort((a, b) => a.member_index - b.member_index));

  const freeAt = tables.map((table, t) => occByTable[t].filter((x) => x === null).length);
  const totalFree = freeAt.reduce((a, b) => a + b, 0);
  const maxTableCap = tables.reduce((m, t) => Math.max(m, t.capacity), 0);
  const exceptions: PlacementException[] = [];
  infos.forEach((p, i) => {
    if (assign[i] >= 0) return;
    if (tables.length === 0) {
      exceptions.push({
        guest_id: p.src.guest_id,
        size: p.size,
        reason: "no_tables",
        detail: `The venue has no tables, so a party of ${p.size} cannot be placed.`,
      });
      return;
    }
    let detail: string;
    if (p.size > maxTableCap) {
      detail = `A party of ${p.size} is larger than any table (the biggest seats ${maxTableCap}), so it cannot sit together.`;
    } else {
      let bt = 0;
      freeAt.forEach((f, t) => {
        if (f > freeAt[bt]) bt = t;
      });
      detail = `No single table has ${p.size} free seats together (the most free at one table is ${freeAt[bt]}, at ${tables[bt].label}; ${totalFree} seats are free across the venue). The party is not split.`;
    }
    exceptions.push({ guest_id: p.src.guest_id, size: p.size, reason: "no_table_with_room", detail });
  });

  const plan: SeatingPlan = { placements, exceptions, tables: [], chairs: [] };
  tables.forEach((table, t) => {
    const occupied = table.capacity - freeAt[t];
    plan.tables.push({ table_id: table.table_id, capacity: table.capacity, occupied, vacant: freeAt[t] });
    table.chairs.forEach((c, pos) => {
      const s = occByTable[t][pos];
      plan.chairs.push({
        seat_id: c.seat_id,
        table_id: table.table_id,
        seat_number: c.seat_number,
        guest_id: s ? infos[s.party].src.guest_id : null,
        member_index: s ? s.member : null,
      });
    });
  });
  return plan;
}

/**
 * A made-up room for when the workbook has no layout: round tables of 6 chairs (the last one
 * smaller if needed) on a tidy grid, a stage at the top and an entrance at the bottom. Marked
 * `illustrative: true`. Chair count equals `capacity` exactly. Coordinates in metres.
 */
export function generateIllustrativeVenue(capacity: number): Venue {
  const cap = Math.max(1, Math.floor(Number.isFinite(capacity) ? capacity : 1));
  const perTable = 6;
  const count = Math.ceil(cap / perTable);
  const cols = Math.max(1, Math.ceil(Math.sqrt(count * 1.5)));
  const rows = Math.ceil(count / cols);
  const pitch = 3;
  const marginX = 1.5;
  const topZone = 5;
  const bottomZone = 3;
  const round2 = (v: number) => Math.round(v * 100) / 100;

  const width = round2(cols * pitch + 2 * marginX);
  const depth = round2(topZone + rows * pitch + bottomZone);

  const tables: Venue["tables"] = [];
  for (let i = 0; i < count; i++) {
    const chairs = i < count - 1 ? perTable : cap - perTable * (count - 1);
    const dia = round2(Math.min(1.8, 0.6 + 0.2 * chairs)); // 6 chairs -> 1.8 m, fewer scale down
    const id = `T${pad2(i + 1)}`;
    tables.push({
      table_id: id,
      table_label: `Table ${i + 1}`,
      shape: "round",
      capacity: chairs,
      center_x_m: round2(marginX + pitch / 2 + (i % cols) * pitch),
      center_y_m: round2(topZone + pitch / 2 + Math.floor(i / cols) * pitch),
      width_m: dia,
      depth_m: dia,
      rotation_deg: 0,
    });
  }
  const stageW = round2(Math.min(8, width - 1));
  const entranceW = round2(Math.min(2.4, width - 1));
  return {
    name: "Illustrative layout",
    illustrative: true,
    room: { width_m: width, depth_m: depth },
    tables,
    seats: [],
    elements: [
      { element_id: "STAGE", element_type: "stage", label: "Stage", x_m: round2((width - stageW) / 2), y_m: 0.5, width_m: stageW, depth_m: 2 },
      { element_id: "ENTRANCE", element_type: "entrance", label: "Entrance", x_m: round2((width - entranceW) / 2), y_m: round2(depth - 0.6), width_m: entranceW, depth_m: 0.6 },
    ],
  };
}
