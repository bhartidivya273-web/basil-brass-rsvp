"use client";

import type { ReactNode } from "react";
import type { Venue, VenueTable } from "@/lib/venue";
import { Centrepiece, PlaceSetting } from "./Flora";
import { S, STATE_META, elementStyle, initials, layoutChairs, type Chair } from "./venueShared";

/**
 * The venue in 3D, drawn as SVG from the same data as the floor plan. There is no 3D engine: a
 * fixed-tilt camera that orbits the room (yaw only), a small projection, extruded tables and chairs,
 * and painter's-algorithm depth ordering. Hover, select, search and filters behave exactly as in 2D.
 */

const PHI = (52 * Math.PI) / 180;
const SIN = Math.sin(PHI);
const COS = Math.cos(PHI);

export type Bounds = { x: number; y: number; w: number; h: number };

type Cam = { c: number; s: number; cx: number; cy: number };
const mkCam = (theta: number, b: Bounds): Cam => ({ c: Math.cos(theta), s: Math.sin(theta), cx: b.x + b.w / 2, cy: b.y + b.h / 2 });

function proj(cam: Cam, X: number, Y: number, Z: number) {
  const x = X - cam.cx;
  const y = Y - cam.cy;
  const rx = x * cam.c - y * cam.s;
  const ry = x * cam.s + y * cam.c;
  return { x: rx * S, y: ry * S * SIN - Z * S * COS, d: ry };
}

/** The camera-fixed matrix that lays plan-space content (px units, 100 per metre) flat at height Z around (X, Y). */
function flat(cam: Cam, X: number, Y: number, Z: number, rotDeg = 0) {
  const o = proj(cam, X, Y, Z);
  const r = (rotDeg * Math.PI) / 180;
  const cr = Math.cos(r);
  const sr = Math.sin(r);
  // plan rotation by r first, then the camera
  const a = cam.c * cr - cam.s * sr;
  const b = cam.c * sr + cam.s * cr;
  const c = -cam.c * sr - cam.s * cr;
  const d = -cam.s * sr + cam.c * cr;
  return `matrix(${a} ${b * SIN} ${c} ${d * SIN} ${o.x} ${o.y})`;
}

const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const toHex = (v: number[]) => `#${v.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("")}`;
const shade = (h: string, f: number) => toHex(hex(h).map((n) => n * f));

/** An extruded polygon. Only the faces that turn toward the camera are drawn, shaded by a fixed light on screen. */
function prism(cam: Cam, base: [number, number][], z0: number, h: number, top: string, side: string, key: string, stroke = "none"): ReactNode {
  const vx = cam.s;
  const vy = cam.c;
  const faces: { d: number; node: ReactNode }[] = [];
  const n = base.length;
  // orientation of the polygon, so "outward" is right for either winding
  let area = 0;
  for (let i = 0; i < n; i++) area += base[i][0] * base[(i + 1) % n][1] - base[(i + 1) % n][0] * base[i][1];
  const sign = area > 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = base[i];
    const [bx, by] = base[(i + 1) % n];
    const ex = bx - ax;
    const ey = by - ay;
    const len = Math.hypot(ex, ey) || 1;
    const nx = (ey / len) * sign;
    const ny = (-ex / len) * sign;
    if (nx * vx + ny * vy <= 0) continue;
    const nrx = nx * cam.c - ny * cam.s;
    const nry = nx * cam.s + ny * cam.c;
    const light = 0.78 + 0.22 * Math.max(-1, Math.min(1, -nrx * 0.8 + nry * 0.35));
    const p = [proj(cam, ax, ay, z0), proj(cam, bx, by, z0), proj(cam, bx, by, z0 + h), proj(cam, ax, ay, z0 + h)];
    faces.push({ d: (p[0].d + p[1].d) / 2, node: <polygon key={`${key}s${i}`} points={p.map((q) => `${q.x},${q.y}`).join(" ")} fill={shade(side, light)} stroke={shade(side, light * 0.92)} strokeWidth={0.6} /> });
  }
  faces.sort((a, b) => a.d - b.d);
  const tp = base.map(([x, y]) => proj(cam, x, y, z0 + h));
  return (
    <g key={key}>
      {faces.map((f) => f.node)}
      <polygon points={tp.map((q) => `${q.x},${q.y}`).join(" ")} fill={top} stroke={stroke} strokeWidth={stroke === "none" ? 0 : 1.2} />
    </g>
  );
}

const rectBase = (cx: number, cy: number, hw: number, hd: number, yawDeg: number): [number, number][] => {
  const r = (yawDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as [number, number][]).map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
};
const ellipseBase = (cx: number, cy: number, rx: number, ry: number, yawDeg: number, n = 30): [number, number][] => {
  const r = (yawDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const x = rx * Math.cos(a);
    const y = ry * Math.sin(a);
    return [cx + x * c - y * s, cy + x * s + y * c] as [number, number];
  });
};

export const FIT3 = (b: Bounds) => {
  const R = (Math.hypot(b.w, b.h) / 2) * S * 0.88;
  const top = -R * SIN - 1.7 * S * COS - 30;
  const bottom = R * SIN + 40;
  return { x: -R * 1.04, y: top, w: R * 2.08, h: bottom - top };
};

export default function Scene3D({
  venue,
  bounds,
  theta,
  chairs,
  sel,
  setSel,
  setHover,
  stageRef,
  matchGuest,
  dimmed,
  closed,
}: {
  venue: Venue;
  bounds: Bounds;
  theta: number;
  chairs: Chair[];
  sel: { kind: "table" | "seat"; id: string } | null;
  setSel: (s: { kind: "table" | "seat"; id: string } | null) => void;
  setHover: (h: { chair: Chair; x: number; y: number } | null) => void;
  stageRef: React.RefObject<HTMLDivElement | null>;
  matchGuest: (g: Chair["guest"]) => boolean;
  dimmed: (c: Chair) => boolean;
  closed: boolean;
}) {
  const cam = mkCam(theta, bounds);
  const { x: bx, y: by, w: bw, h: bh } = bounds;
  const vx = cam.s;
  const vy = cam.c;

  // ---- the room: slab, floor boards, two back walls ----
  const room = rectBase(bx + bw / 2, by + bh / 2, bw / 2, bh / 2, 0);
  const floor = prism(cam, room, -0.14, 0.14, "#f3eae3", "#d9c9bf", "slab", "#e2d4cb");
  const boards: ReactNode[] = [];
  for (let y = by + 0.3; y < by + bh; y += 0.3) boards.push(<path key={`h${y}`} d={`M${bx * S} ${y * S} H${(bx + bw) * S}`} />);
  for (let y = by; y < by + bh; y += 0.6) for (let x = bx + ((Math.round(y * 10) % 2) * 0.9 + 0.6); x < bx + bw; x += 1.8) boards.push(<path key={`v${x}-${y}`} d={`M${x * S} ${y * S} V${Math.min(by + bh, y + 0.3) * S}`} />);
  const walls: ReactNode[] = [];
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = room[i];
    const [cx, cy] = room[(i + 1) % 4];
    const ex = cx - ax;
    const ey = cy - ay;
    const len = Math.hypot(ex, ey);
    const nx = ey / len;
    const ny = -ex / len; // outward for this winding
    if (nx * vx + ny * vy < -0.05) {
      const t = 0.1;
      walls.push(prism(cam, [[ax, ay], [cx, cy], [cx + nx * t, cy + ny * t], [ax + nx * t, ay + ny * t]], 0, 0.9, "#efe4dd", "#e4d6cd", `wall${i}`));
    }
  }

  type Item = { d: number; node: ReactNode };
  const items: Item[] = [];
  const badges: Item[] = [];

  // ---- stage, buffet, entrance and the rest ----
  for (const e of venue.elements) {
    if (e.element_type === "room") continue;
    const st = elementStyle(e.element_type);
    const cx = e.x_m + e.width_m / 2;
    const cy = e.y_m + e.depth_m / 2;
    const base = rectBase(cx, cy, e.width_m / 2, e.depth_m / 2, 0);
    const h = e.element_type === "stage" ? 0.45 : e.element_type === "buffet" ? 0.85 : e.element_type === "bar" ? 1.0 : e.element_type === "dance_floor" ? 0.03 : e.element_type === "aisle" || e.element_type === "entrance" ? 0.012 : 0.2;
    const sideCol = e.element_type === "stage" ? "#39243f" : e.element_type === "buffet" ? "#e7d9bd" : st.stroke;
    const vertical = e.depth_m > e.width_m * 1.6;
    const label = proj(cam, cx, cy, h);
    items.push({
      d: proj(cam, cx, cy, 0).d,
      node: (
        <g key={e.element_id}>
          {prism(cam, base, 0, h, st.fill, sideCol, `el${e.element_id}`, st.stroke)}
          {e.element_type === "stage" && (
            <polygon points={rectBase(cx, cy, e.width_m / 2 - 0.08, e.depth_m / 2 - 0.08, 0).map(([x, y]) => { const p = proj(cam, x, y, h + 0.003); return `${p.x},${p.y}`; }).join(" ")} fill="none" stroke="#c9b5e8" strokeOpacity={0.6} strokeWidth={1.5} />
          )}
          {e.element_type === "buffet" &&
            Array.from({ length: Math.max(2, Math.floor((vertical ? e.depth_m : e.width_m) / 0.5)) }, (_, k) => {
              const dx = vertical ? 0 : -e.width_m / 2 + 0.25 + k * 0.5;
              const dy = vertical ? -e.depth_m / 2 + 0.25 + k * 0.5 : 0;
              return (
                <g key={k} transform={flat(cam, cx + dx, cy + dy, h + 0.004)}>
                  <circle r={9} fill="#ffffff" stroke="#c9a86a" />
                </g>
              );
            })}
          <g transform={flat(cam, cx, cy, h + 0.006, vertical ? -90 : 0)}>
            <text textAnchor="middle" dominantBaseline="central" fontSize={Math.min(20, Math.max(12, Math.min(e.width_m, e.depth_m) * S * 0.34))} fontWeight="800" fill={st.label} style={{ fontFamily: "var(--head)", letterSpacing: "0.05em", textTransform: "uppercase" }}>
              {e.label}
            </text>
          </g>
          <circle cx={label.x} cy={label.y} r={0} />
        </g>
      ),
    });
  }

  // ---- tables ----
  const byTable = new Map<string, Chair[]>();
  for (const c of chairs) byTable.set(c.table_id, [...(byTable.get(c.table_id) ?? []), c]);

  const TABLE_H = 0.74;
  for (const t of venue.tables as VenueTable[]) {
    const round = t.shape === "round" || t.shape === "oval";
    const tx = t.center_x_m;
    const ty = t.center_y_m;
    const hw = t.width_m / 2;
    const hd = t.depth_m / 2;
    const pos = layoutChairs(t);
    const tc = byTable.get(t.table_id) ?? [];
    const occupied = tc.filter((c) => c.state === "confirmed" || c.state === "requested").length;
    const selected = (sel?.kind === "table" && sel.id === t.table_id) || (sel?.kind === "seat" && tc.some((c) => c.seat_id === sel.id));
    const base = round ? ellipseBase(tx, ty, hw + 0.02, hd + 0.02, t.rotation_deg) : rectBase(tx, ty, hw + 0.02, hd + 0.02, t.rotation_deg);
    const rotR = (t.rotation_deg * Math.PI) / 180;
    const world = (lx: number, ly: number) => [tx + lx * Math.cos(rotR) - ly * Math.sin(rotR), ty + lx * Math.sin(rotR) + ly * Math.cos(rotR)] as const;
    const topPts = base.map(([x, y]) => proj(cam, x, y, TABLE_H));
    const shadow = proj(cam, tx + 0.05, ty + 0.06, 0.004);
    const tagPos = proj(cam, tx + vx * (Math.max(hw, hd) + 0.2), ty + vy * (Math.max(hw, hd) + 0.2), 0.05);

    items.push({
      d: proj(cam, tx, ty, 0).d,
      node: (
        <g key={`t-${t.table_id}`} data-table role="button" tabIndex={0} aria-label={`Table ${t.table_label}, ${occupied} of ${t.capacity} seats ${closed ? "confirmed" : "requested"}`} onClick={() => setSel({ kind: "table", id: t.table_id })} onKeyDown={(e) => e.key === "Enter" && setSel({ kind: "table", id: t.table_id })} style={{ cursor: "pointer" }}>
          <g transform={flat(cam, tx, ty, 0.003)}>
            <ellipse cx={5} cy={6} rx={(hw + 0.14) * S} ry={(hd + 0.14) * S} fill="#39243f" fillOpacity={0.09} />
          </g>
          {prism(cam, base, 0, TABLE_H, "#fff8f3", "#f4e9e1", `tb${t.table_id}`, selected ? "#8a68bd" : "#e2d4cb")}
          <polygon points={topPts.map((q) => `${q.x},${q.y}`).join(" ")} fill="none" stroke={selected ? "#8a68bd" : "none"} strokeWidth={selected ? 3 : 0} />
          <g transform={flat(cam, tx, ty, TABLE_H + 0.004, t.rotation_deg)}>
            {round ? <ellipse rx={hw * S * 0.74} ry={hd * S * 0.74} fill="none" stroke="#efe4dd" strokeWidth={2} /> : <rect x={-hw * S * 0.9} y={-hd * S * 0.7} width={t.width_m * S * 0.9} height={t.depth_m * S * 0.7} rx={6} fill="none" stroke="#efe4dd" strokeWidth={2} />}
            {pos.map((p, i) => {
              const ang = (Math.atan2(p.y, p.x) * 180) / Math.PI;
              return (
                <g key={i} transform={`translate(${p.x * S * 0.5} ${p.y * S * 0.5}) rotate(${ang - 90})`}>
                  <PlaceSetting s={round ? Math.max(0.55, Math.min(1, t.width_m / 1.8)) : 0.8} />
                </g>
              );
            })}
          </g>
          {/* the centrepiece stands a little above the cloth */}
          <g transform={flat(cam, tx, ty, TABLE_H + 0.012, t.rotation_deg)}>
            <ellipse rx={20} ry={20} cx={3} cy={4} fill="#39243f" fillOpacity={0.12} />
          </g>
          <g transform={flat(cam, tx, ty, TABLE_H + 0.16, t.rotation_deg)}>
            <Centrepiece r={Math.max(12, Math.min(t.width_m, t.depth_m) * S * 0.16)} cloth />
          </g>
          <g transform={`translate(${tagPos.x} ${tagPos.y})`}>
            <rect x={-30} y={-2} width={60} height={26} rx={7} fill="#ffffff" stroke="#e2d4cb" strokeWidth={1.1} />
            <text textAnchor="middle" y={11} fontSize={12} fontWeight={800} fill="#39243f" style={{ fontFamily: "var(--head)" }}>{t.table_label}</text>
            <text textAnchor="middle" y={21} fontSize={8.5} fontWeight={700} fill="#76627b" style={{ fontFamily: "var(--head)" }}>{t.table_id} · {occupied}/{t.capacity}</text>
          </g>
          <circle cx={shadow.x} cy={shadow.y} r={0} />
        </g>
      ),
    });

    // ---- chairs ----
    for (const c of tc) {
      const p = pos[c.seat_number - 1];
      if (!p) continue;
      const meta = STATE_META[c.state];
      const yaw = p.theta + t.rotation_deg;
      const yr = (yaw * Math.PI) / 180;
      const [wx, wy] = world(p.x, p.y);
      const ox = -Math.sin(yr); // outward, in the world plan
      const oy = Math.cos(yr);
      const seatBase = rectBase(wx, wy, 0.21, 0.2, yaw);
      const backBase = rectBase(wx + ox * 0.2, wy + oy * 0.2, 0.21, 0.035, yaw);
      const postBase = rectBase(wx, wy, 0.04, 0.04, yaw);
      const dim = dimmed(c);
      const hit = matchGuest(c.guest);
      const isSel = sel?.kind === "seat" && sel.id === c.seat_id;
      const label = `${c.table_id} seat ${c.seat_number}: ${meta.label}${c.guest ? `, ${c.guest.name}${c.member ? ` (guest ${c.member})` : ""}` : ""}`;
      const top = proj(cam, wx, wy, 1.22);
      const seatTop = proj(cam, wx, wy, 0.5);
      const handlers = {
        onClick: (e: React.MouseEvent) => {
          e.stopPropagation();
          setSel({ kind: "seat", id: c.seat_id });
        },
        onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && setSel({ kind: "seat", id: c.seat_id }),
        onPointerEnter: (e: React.PointerEvent) => {
          const r = stageRef.current?.getBoundingClientRect();
          if (r) setHover({ chair: c, x: e.clientX - r.left, y: e.clientY - r.top });
        },
        onPointerLeave: () => setHover(null),
      };
      items.push({
        d: proj(cam, wx, wy, 0).d + 0.001,
        node: (
          <g key={c.seat_id} data-chair role="button" tabIndex={0} aria-label={label} opacity={dim ? 0.25 : 1} style={{ cursor: "pointer", transition: "opacity 0.25s" }} {...handlers}>
            <g transform={flat(cam, wx, wy, 0.003)}><ellipse rx={22} ry={22} cx={2} cy={3} fill="#39243f" fillOpacity={0.08} /></g>
            <g className="chair-body" data-state={c.state}>
              {prism(cam, postBase, 0, 0.4, meta.back, meta.back, `po${c.seat_id}`)}
              {prism(cam, seatBase, 0.4, 0.07, meta.fill, meta.back, `se${c.seat_id}`, isSel ? "#f47c6c" : meta.dashed ? meta.back : "none")}
              {prism(cam, backBase, 0.47, 0.5, meta.fill, meta.back, `ba${c.seat_id}`)}
            </g>
            {hit && (
              <g transform={flat(cam, wx, wy, 0.5)}>
                <ellipse rx={34} ry={34} fill="none" stroke="#f47c6c" strokeWidth={4} className="chair-pulse" />
              </g>
            )}
          </g>
        ),
      });
      // a small upright badge above each chair: who, and the seat state (never colour alone)
      const occupiedSeat = c.guest && (c.state === "confirmed" || c.state === "requested");
      badges.push({
        d: proj(cam, wx, wy, 0).d,
        node: (
          <g key={`b${c.seat_id}`} transform={`translate(${top.x} ${top.y})`} opacity={dim ? 0.25 : 1} pointerEvents="none">
            <circle r={12} fill={occupiedSeat ? meta.fill : "#ffffff"} stroke={meta.back} strokeWidth={1.4} strokeDasharray={meta.dashed ? "3 2" : undefined} />
            <text textAnchor="middle" dominantBaseline="central" y={0.5} fontSize={occupiedSeat && !c.member ? 9.5 : 11} fontWeight={800} fill={occupiedSeat ? meta.text : "#8c7a90"} style={{ fontFamily: "var(--head)" }}>
              {occupiedSeat ? (c.member ? `+${c.member}` : initials(c.guest!.name)) : meta.glyph || "·"}
            </text>
            {occupiedSeat && (
              <g transform="translate(9 -9)">
                <circle r={6.5} fill="#ffffff" stroke={meta.back} strokeWidth={1.2} />
                <text textAnchor="middle" dominantBaseline="central" fontSize={8.5} fontWeight={800} fill={meta.fill === "#39243f" ? "#176b42" : "#5d3f8f"}>{meta.glyph}</text>
              </g>
            )}
            {c.guest?.vip && occupiedSeat && (
              <g transform="translate(-9 -9)">
                <circle r={6.5} fill="#f47c6c" />
                <text textAnchor="middle" dominantBaseline="central" fontSize={8.5} fontWeight={800} fill="#39243f">★</text>
              </g>
            )}
          </g>
        ),
      });
      void seatTop;
    }
  }

  items.sort((a, b) => a.d - b.d);
  badges.sort((a, b) => a.d - b.d);

  return (
    <g>
      {floor}
      <g transform={flat(cam, 0, 0, 0.004)} stroke="#39243f" strokeOpacity={0.05} strokeWidth={1} fill="none">
        {boards}
      </g>
      {walls}
      {items.map((i) => i.node)}
      {badges.map((i) => i.node)}
    </g>
  );
}
