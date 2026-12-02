import type { SeatingPlan } from "@/lib/seating";
import type { ViewGuest } from "@/lib/view";
import type { Venue, VenueElement, VenueTable } from "@/lib/venue";

/** Shared by the 2D floor plan and the 3D scene: seat states, chair layout around a table, element colours. */

export const S = 100; // pixels per metre

export type ChairState = "confirmed" | "requested" | "awaiting" | "clarifying" | "released" | "vacant" | "unassigned";

export type Chair = {
  seat_id: string;
  table_id: string;
  seat_number: number;
  state: ChairState;
  guest: ViewGuest | null;
  member: number | null;
  /** The host planned this seat for someone. */
  planned: boolean;
};

export const STATE_META: Record<ChairState, { label: string; glyph: string; fill: string; back: string; text: string; dashed?: boolean }> = {
  confirmed: { label: "Confirmed seat", glyph: "✓", fill: "#39243f", back: "#2a1830", text: "#ffffff" },
  requested: { label: "Positive RSVP (provisional)", glyph: "+", fill: "#c9b5e8", back: "#a98ed3", text: "#39243f" },
  awaiting: { label: "Planned, awaiting reply", glyph: "…", fill: "#efe4de", back: "#cdbfb6", text: "#5a465f" },
  clarifying: { label: "Clarification required", glyph: "?", fill: "#dbe6fb", back: "#a9c0f2", text: "#2456b8" },
  released: { label: "Declined, seat released", glyph: "✕", fill: "#ffffff", back: "#e0d2c9", text: "#8c7a90", dashed: true },
  vacant: { label: "Vacant seat", glyph: "", fill: "#ffffff", back: "#d6c8bf", text: "#8c7a90" },
  unassigned: { label: "Unassigned seat", glyph: "–", fill: "#ffffff", back: "#d6c8bf", text: "#8c7a90", dashed: true },
};

export function deriveChairs(venue: Venue, guests: ViewGuest[], closed: boolean, plan: SeatingPlan | null, reveal: Set<string> | null): Chair[] {
  const byId = new Map(guests.map((g) => [g.guest_id, g]));
  const chairs: Chair[] = [];
  const planned = new Map(venue.seats.map((s) => [s.seat_id, s]));
  const planChair = new Map((plan?.chairs ?? []).map((c) => [c.seat_id, c]));
  for (const t of venue.tables) {
    const rows = venue.seats.filter((s) => s.table_id === t.table_id);
    for (let n = 1; n <= t.capacity; n++) {
      const row = rows.find((r) => r.seat_number === n);
      const seat_id = row?.seat_id ?? `${t.table_id}-S${String(n).padStart(2, "0")}`;
      const p = planned.get(seat_id);
      const base = { seat_id, table_id: t.table_id, seat_number: n, planned: !!p?.planned_guest_id };
      if (closed && plan) {
        const pc = planChair.get(seat_id);
        const shown = pc?.guest_id && (reveal === null || reveal.has(pc.guest_id));
        if (shown && pc?.guest_id) chairs.push({ ...base, state: "confirmed", guest: byId.get(pc.guest_id) ?? null, member: pc.member_index });
        else chairs.push({ ...base, state: "vacant", guest: null, member: null });
        continue;
      }
      if (p?.planned_guest_id) {
        const g = byId.get(p.planned_guest_id) ?? null;
        const m = p.party_member_index ?? 0;
        let state: ChairState = "awaiting";
        if (g) {
          if (g.status === "ACCEPTED" || g.status === "ATTENDING") state = m <= g.plus_ones ? "requested" : "released";
          else if (g.status === "CLARIFYING") state = "clarifying";
          else if (g.status === "DECLINED" || g.status === "NO_REPLY" || g.status === "WAITLISTED") state = "released";
        }
        chairs.push({ ...base, state, guest: g, member: m });
      } else chairs.push({ ...base, state: "unassigned", guest: null, member: null });
    }
  }
  return chairs;
}

/** Chair centre positions and facing for one table, in the table's own frame (metres, centre at 0,0). */
export function layoutChairs(t: VenueTable): { x: number; y: number; theta: number }[] {
  const n = t.capacity;
  const off = 0.36;
  const out: { x: number; y: number; theta: number }[] = [];
  const rx = t.width_m / 2;
  const ry = t.depth_m / 2;
  if (t.shape === "round" || t.shape === "oval") {
    for (let i = 0; i < n; i++) {
      const a = (-90 + (i * 360) / n) * (Math.PI / 180);
      out.push({ x: (rx + off) * Math.cos(a), y: (ry + off) * Math.sin(a), theta: (a * 180) / Math.PI - 90 });
    }
    return out;
  }
  const sides: { count: number; side: "top" | "right" | "bottom" | "left" }[] =
    t.shape === "square"
      ? (["top", "right", "bottom", "left"] as const).map((side, k) => ({ side, count: Math.floor(n / 4) + (k < n % 4 ? 1 : 0) }))
      : [
          { side: "top", count: Math.ceil(n / 2) },
          { side: "bottom", count: Math.floor(n / 2) },
        ];
  for (const { side, count } of sides) {
    for (let k = 0; k < count; k++) {
      const f = (k + 0.5) / count;
      if (side === "top") out.push({ x: -rx + f * 2 * rx, y: -ry - off, theta: 180 });
      if (side === "bottom") out.push({ x: rx - f * 2 * rx, y: ry + off, theta: 0 });
      if (side === "right") out.push({ x: rx + off, y: -ry + f * 2 * ry, theta: 270 });
      if (side === "left") out.push({ x: -rx - off, y: ry - f * 2 * ry, theta: 90 });
    }
  }
  return out;
}

export const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
export const seatDiet = (g: ViewGuest | null, m: number | null): string[] => (!g || m === null ? [] : m === 0 ? g.dietary.guest : (g.dietary.plus_ones[m - 1] ?? []));

export function elementStyle(t: VenueElement["element_type"]): { fill: string; stroke: string; label: string } {
  switch (t) {
    case "stage":
      return { fill: "#39243f", stroke: "#39243f", label: "#ffffff" };
    case "entrance":
      return { fill: "#fdeae6", stroke: "#f47c6c", label: "#b23f30" };
    case "buffet":
      return { fill: "#f6eedf", stroke: "#c9a86a", label: "#7a5a1c" };
    case "bar":
      return { fill: "#f0e8fa", stroke: "#8a68bd", label: "#5d3f8f" };
    case "dance_floor":
      return { fill: "#eef3fb", stroke: "#a9c0f2", label: "#2456b8" };
    case "aisle":
      return { fill: "#fff8f3", stroke: "#e9ddd5", label: "#8c7a90" };
    default:
      return { fill: "#f7eee8", stroke: "#d9cac1", label: "#5a465f" };
  }
}

