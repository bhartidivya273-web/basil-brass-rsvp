"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SeatingPlan } from "@/lib/seating";
import type { AllocationStep } from "@/lib/sandbox";
import type { ViewGuest } from "@/lib/view";
import type { Venue, VenueElement, VenueTable } from "@/lib/venue";
import { DIET_META } from "@/lib/dietaryReport";
import { Badge, I, StatusBadge, plural } from "./ui";
import { Centrepiece, PlaceSetting } from "./Flora";
import Scene3D, { FIT3 } from "./Scene3D";
import { S, STATE_META, deriveChairs, elementStyle, initials, layoutChairs, seatDiet, type Chair, type ChairState } from "./venueShared";

/**
 * The venue as an overhead floor plan, generated entirely from the workbook's Tables, Seats and
 * Venue_Layout (or, with no layout supplied, from the capacity alone and labelled illustrative).
 * Chairs show who sits where: before close, the host's PLANNED seats and what each guest has said;
 * after close, the confirmed allocation. Colour is never the only signal: every state also has a glyph.
 */

type Vb = { x: number; y: number; w: number; h: number };

export default function VenueMap({
  venue,
  illustrative,
  guests,
  closed,
  plan,
  allocation,
  reveal,
  compact = false,
  onOpenGuest,
  eventName,
}: {
  venue: Venue;
  illustrative: boolean;
  guests: ViewGuest[];
  closed: boolean;
  plan: SeatingPlan | null;
  allocation: AllocationStep[];
  /** Guests whose confirmed seats are shown so far (a controlled replay). Null shows all. When omitted, the map plays its own seating-in once when it comes into view. */
  reveal?: Set<string> | null;
  compact?: boolean;
  onOpenGuest?: (id: string) => void;
  eventName?: string;
}) {
  // Uncontrolled: seats fill in by themselves, once, when the plan comes into view. The order is the allocation the rules already made.
  const [auto, setAuto] = useState<number | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const played = useRef(false);
  const attendingOrder = useMemo(() => allocation.filter((a) => a.outcome === "attending").map((a) => a.guest_id), [allocation]);
  useEffect(() => {
    if (!closed) played.current = false;
  }, [closed]);
  useEffect(() => {
    if (reveal !== undefined || !closed || played.current || attendingOrder.length === 0) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const run = () => {
      if (played.current) return;
      played.current = true;
      setAuto(0);
      let n = 0;
      timer = setInterval(() => {
        n++;
        setAuto(n);
        if (n >= attendingOrder.length) {
          if (timer) clearInterval(timer);
          setTimeout(() => setAuto(null), 300);
        }
      }, 380);
    };
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      run();
      return () => {
        if (timer) clearInterval(timer);
      };
    }
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && (run(), io.disconnect()), { threshold: 0.25 });
    io.observe(el);
    return () => {
      io.disconnect();
      if (timer) clearInterval(timer);
    };
  }, [reveal, closed, attendingOrder]);
  const revealSet = reveal !== undefined ? reveal : auto === null ? null : new Set(attendingOrder.slice(0, auto));
  const chairs = useMemo(() => deriveChairs(venue, guests, closed, plan, revealSet), [venue, guests, closed, plan, revealSet]);
  const chairsByTable = useMemo(() => {
    const m = new Map<string, Chair[]>();
    for (const c of chairs) m.set(c.table_id, [...(m.get(c.table_id) ?? []), c]);
    return m;
  }, [chairs]);

  const bounds = useMemo(() => {
    if (venue.room) return { x: 0, y: 0, w: venue.room.width_m, h: venue.room.depth_m };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const t of venue.tables) {
      const r = Math.max(t.width_m, t.depth_m) / 2 + 0.9;
      minX = Math.min(minX, t.center_x_m - r); maxX = Math.max(maxX, t.center_x_m + r);
      minY = Math.min(minY, t.center_y_m - r); maxY = Math.max(maxY, t.center_y_m + r);
    }
    for (const e of venue.elements) {
      minX = Math.min(minX, e.x_m); maxX = Math.max(maxX, e.x_m + e.width_m);
      minY = Math.min(minY, e.y_m); maxY = Math.max(maxY, e.y_m + e.depth_m);
    }
    if (!isFinite(minX)) return { x: 0, y: 0, w: 10, h: 8 };
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }, [venue]);

  const fit: Vb = useMemo(() => ({ x: (bounds.x - 0.4) * S, y: (bounds.y - 0.4) * S, w: (bounds.w + 0.8) * S, h: (bounds.h + 0.8) * S }), [bounds]);
  const [mode, setMode] = useState<"2d" | "3d">("3d");
  const [theta, setTheta] = useState(28);
  const fit3 = useMemo(() => FIT3(bounds), [bounds]);
  const fitNow = mode === "3d" ? fit3 : fit;
  const [vb, setVb] = useState<Vb>(fitNow);
  useEffect(() => setVb(fitNow), [fitNow]);
  // Entering 3D sweeps the camera in from the side, once and quickly.
  useEffect(() => {
    if (mode !== "3d") return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / 1100);
      setTheta(28 - 40 * Math.pow(1 - p, 3));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [mode]);

  const [sel, setSel] = useState<{ kind: "table" | "seat"; id: string } | null>(null);
  const [hover, setHover] = useState<{ chair: Chair; x: number; y: number } | null>(null);
  const [query, setQuery] = useState("");
  const [vipOnly, setVipOnly] = useState(false);
  const [diet, setDiet] = useState("");
  const [full, setFull] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; vb: Vb; theta: number } | null>(null);

  const q = query.trim().toLowerCase();
  const matchGuest = (g: ViewGuest | null) => !!g && !!q && (g.name.toLowerCase().includes(q) || g.guest_id.toLowerCase().includes(q));
  const dietTerms = useMemo(() => {
    const s = new Set<string>();
    for (const c of chairs) for (const t of seatDiet(c.guest, c.member)) s.add(t);
    return [...s];
  }, [chairs]);
  const dimmed = (c: Chair) => {
    if (vipOnly && !c.guest?.vip) return true;
    if (diet && !seatDiet(c.guest, c.member).includes(diet)) return true;
    return false;
  };

  const zoom = (f: number, cx?: number, cy?: number) =>
    setVb((v) => {
      const nw = Math.min(fitNow.w * 1.4, Math.max(fitNow.w / 6, v.w * f));
      const nh = (nw / v.w) * v.h;
      const px = cx ?? v.x + v.w / 2;
      const py = cy ?? v.y + v.h / 2;
      return { x: px - ((px - v.x) / v.w) * nw, y: py - ((py - v.y) / v.h) * nh, w: nw, h: nh };
    });

  const toSvg = (ev: { clientX: number; clientY: number }) => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: vb.x + ((ev.clientX - r.left) / r.width) * vb.w, y: vb.y + ((ev.clientY - r.top) / r.height) * vb.h };
  };

  const tableOf = (id: string) => venue.tables.find((t) => t.table_id === id);
  const waitlisted = allocation.filter((a) => a.outcome === "waitlisted");
  const placeEx = plan?.exceptions ?? [];

  const selTable = sel ? (sel.kind === "table" ? tableOf(sel.id) : tableOf(chairs.find((c) => c.seat_id === sel.id)?.table_id ?? "")) : null;
  const selChair = sel?.kind === "seat" ? chairs.find((c) => c.seat_id === sel.id) : null;

  const map = (
    <div className="venue-stage" ref={stageRef}>
      <svg
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        role="group"
        aria-label={`Venue floor plan${illustrative ? " (illustrative)" : ""}: ${venue.tables.length} tables, ${chairs.length} chairs`}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey && !e.shiftKey) return;
          e.preventDefault();
          const p = toSvg(e);
          zoom(e.deltaY > 0 ? 1.12 : 0.89, p.x, p.y);
        }}
        onPointerDown={(e) => {
          if ((e.target as Element).closest("[data-chair],[data-table]")) return;
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, vb, theta };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          if (mode === "3d") {
            setTheta(drag.current.theta - (e.clientX - drag.current.x) * 0.35);
            return;
          }
          const r = stageRef.current!.getBoundingClientRect();
          const dx = ((e.clientX - drag.current.x) / r.width) * drag.current.vb.w;
          const dy = ((e.clientY - drag.current.y) / r.height) * drag.current.vb.h;
          setVb({ ...drag.current.vb, x: drag.current.vb.x - dx, y: drag.current.vb.y - dy });
        }}
        onPointerUp={() => (drag.current = null)}
        onClick={(e) => {
          if (!(e.target as Element).closest("[data-chair],[data-table]")) setSel(null);
        }}
      >
        <defs>
          <filter id="vm-shadow" x="-20%" y="-20%" width="140%" height="150%">
            <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#39243f" floodOpacity="0.16" />
          </filter>
          <pattern id="vm-grid" width="200" height="100" patternUnits="userSpaceOnUse">
            <path d="M0 0H200M0 25H200M0 50H200M0 75H200" fill="none" stroke="#39243f" strokeOpacity="0.045" strokeWidth="1" />
            <path d="M60 0V25M140 25V50M20 50V75M100 75V100M180 0V25M60 50V75M140 75V100" fill="none" stroke="#39243f" strokeOpacity="0.04" strokeWidth="1" />
          </pattern>
          <linearGradient id="vm-floor" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fffbf8" />
            <stop offset="1" stopColor="#f7eee8" />
          </linearGradient>
        </defs>

        {mode === "3d" ? (
          <Scene3D venue={venue} bounds={bounds} theta={(theta * Math.PI) / 180} chairs={chairs} sel={sel} setSel={setSel} setHover={setHover} stageRef={stageRef} matchGuest={matchGuest} dimmed={dimmed} closed={closed} />
        ) : (
          <>
        {/* The room */}
        <rect x={bounds.x * S} y={bounds.y * S} width={bounds.w * S} height={bounds.h * S} fill="url(#vm-floor)" />
        <rect x={bounds.x * S} y={bounds.y * S} width={bounds.w * S} height={bounds.h * S} fill="url(#vm-grid)" />
        {venue.room && <rect x={0} y={0} width={venue.room.width_m * S} height={venue.room.depth_m * S} fill="none" stroke="#39243f" strokeWidth="6" />}

        {venue.elements
          .filter((e) => e.element_type !== "room")
          .map((e) => {
            const st = elementStyle(e.element_type);
            const vertical = e.depth_m > e.width_m * 1.6;
            return (
              <g key={e.element_id}>
                <rect x={e.x_m * S} y={e.y_m * S} width={e.width_m * S} height={e.depth_m * S} rx={e.element_type === "stage" ? 6 : 4} fill={st.fill} stroke={st.stroke} strokeWidth="2" filter={e.element_type === "stage" ? "url(#vm-shadow)" : undefined} />
                {e.element_type === "stage" && <rect x={e.x_m * S + 6} y={e.y_m * S + 6} width={e.width_m * S - 12} height={e.depth_m * S - 12} rx={4} fill="none" stroke="#c9b5e8" strokeOpacity="0.55" strokeWidth="1.5" />}
                {e.element_type === "buffet" &&
                  Array.from({ length: Math.max(2, Math.floor((vertical ? e.depth_m : e.width_m) / 0.5)) }, (_, k) => (
                    <circle key={k} cx={vertical ? (e.x_m + e.width_m / 2) * S : (e.x_m + 0.25 + k * 0.5) * S} cy={vertical ? (e.y_m + 0.25 + k * 0.5) * S : (e.y_m + e.depth_m / 2) * S} r={9} fill="#fff" stroke="#c9a86a" />
                  ))}
                <text
                  x={(e.x_m + e.width_m / 2) * S}
                  y={(e.y_m + e.depth_m / 2) * S}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={Math.min(22, Math.max(13, Math.min(e.width_m, e.depth_m) * S * 0.4))}
                  fontWeight="700"
                  fill={st.label}
                  transform={vertical ? `rotate(-90 ${(e.x_m + e.width_m / 2) * S} ${(e.y_m + e.depth_m / 2) * S})` : undefined}
                  style={{ fontFamily: "var(--head)", letterSpacing: "0.04em", textTransform: "uppercase" }}
                >
                  {e.label}
                </text>
              </g>
            );
          })}

        {/* Tables and chairs */}
        {venue.tables.map((t) => {
          const cx = t.center_x_m * S;
          const cy = t.center_y_m * S;
          const pos = layoutChairs(t);
          const tc = chairsByTable.get(t.table_id) ?? [];
          const isSel = sel?.kind === "table" ? sel.id === t.table_id : selTable?.table_id === t.table_id;
          const round = t.shape === "round" || t.shape === "oval";
          const occupied = tc.filter((c) => c.state === "confirmed" || c.state === "requested").length;
          return (
            <g key={t.table_id} transform={`translate(${cx} ${cy}) rotate(${t.rotation_deg})`}>
              {/* the table */}
              <g data-table role="button" tabIndex={0} aria-label={`Table ${t.table_label}, ${occupied} of ${t.capacity} seats ${closed ? "confirmed" : "requested"}`} onClick={() => setSel({ kind: "table", id: t.table_id })} onKeyDown={(e) => e.key === "Enter" && setSel({ kind: "table", id: t.table_id })} style={{ cursor: "pointer" }}>
                {round ? (
                  <ellipse rx={(t.width_m / 2) * S} ry={(t.depth_m / 2) * S} fill="#ffffff" stroke={isSel ? "#8a68bd" : "#e2d4cb"} strokeWidth={isSel ? 5 : 2} filter="url(#vm-shadow)" />
                ) : (
                  <rect x={(-t.width_m / 2) * S} y={(-t.depth_m / 2) * S} width={t.width_m * S} height={t.depth_m * S} rx={10} fill="#ffffff" stroke={isSel ? "#8a68bd" : "#e2d4cb"} strokeWidth={isSel ? 5 : 2} filter="url(#vm-shadow)" />
                )}
                {/* tablecloth fold, place settings and a floral centrepiece */}
                {round ? <ellipse rx={(t.width_m / 2) * S * 0.74} ry={(t.depth_m / 2) * S * 0.74} fill="none" stroke="#efe4dd" strokeWidth="2" /> : <rect x={(-t.width_m / 2) * S * 0.9} y={(-t.depth_m / 2) * S * 0.7} width={t.width_m * S * 0.9} height={t.depth_m * S * 0.7} rx={6} fill="none" stroke="#efe4dd" strokeWidth="2" />}
                {pos.map((p, i) => {
                  const k = 0.5;
                  const ang = (Math.atan2(p.y, p.x) * 180) / Math.PI;
                  return (
                    <g key={i} transform={`translate(${p.x * S * k} ${p.y * S * k}) rotate(${ang - 90})`}>
                      <PlaceSetting s={round ? Math.max(0.55, Math.min(1, t.width_m / 1.8)) : 0.8} />
                    </g>
                  );
                })}
                <Centrepiece r={Math.max(12, Math.min(t.width_m, t.depth_m) * S * 0.16)} cloth />
                <g transform={`rotate(${-t.rotation_deg})`}>
                  <rect x={-34} y={Math.max(20, Math.min(t.width_m, t.depth_m) * S * 0.26)} width={68} height={30} rx={8} fill="#ffffff" stroke="#e2d4cb" strokeWidth="1.2" filter="url(#vm-shadow)" />
                  <text textAnchor="middle" y={Math.max(20, Math.min(t.width_m, t.depth_m) * S * 0.26) + 13} fontSize="13" fontWeight="800" fill="#39243f" style={{ fontFamily: "var(--head)" }}>
                    {t.table_label}
                  </text>
                  <text textAnchor="middle" y={Math.max(20, Math.min(t.width_m, t.depth_m) * S * 0.26) + 25} fontSize="9.5" fontWeight="700" fill="#76627b" style={{ fontFamily: "var(--head)" }}>
                    {t.table_id} · {occupied}/{t.capacity}
                  </text>
                </g>
              </g>
              {/* chairs */}
              {tc.map((c) => {
                const p = pos[c.seat_number - 1];
                if (!p) return null;
                const meta = STATE_META[c.state];
                const hit = matchGuest(c.guest);
                const isSeatSel = sel?.kind === "seat" && sel.id === c.seat_id;
                const dim = dimmed(c);
                const label = `${c.table_id} seat ${c.seat_number}: ${meta.label}${c.guest ? `, ${c.guest.name}${c.member ? ` (guest ${c.member})` : ""}` : ""}`;
                return (
                  <g
                    key={c.seat_id}
                    data-chair
                    role="button"
                    tabIndex={0}
                    aria-label={label}
                    transform={`translate(${p.x * S} ${p.y * S}) rotate(${p.theta}) scale(0.9)`}
                    opacity={dim ? 0.25 : 1}
                    style={{ cursor: "pointer", transition: "opacity 0.25s" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSel({ kind: "seat", id: c.seat_id });
                    }}
                    onKeyDown={(e) => e.key === "Enter" && setSel({ kind: "seat", id: c.seat_id })}
                    onPointerEnter={(e) => {
                      const r = stageRef.current!.getBoundingClientRect();
                      setHover({ chair: c, x: e.clientX - r.left, y: e.clientY - r.top });
                    }}
                    onPointerLeave={() => setHover(null)}
                  >
                    {/* back, then seat */}
                    <g className="chair-body" data-state={c.state}>
                    <rect x={-22} y={12} width={44} height={9} rx={4.5} fill={meta.back} />
                    <rect x={-20} y={-20} width={40} height={36} rx={11} fill={meta.fill} stroke={isSeatSel ? "#f47c6c" : meta.dashed ? meta.back : "#00000014"} strokeWidth={isSeatSel ? 4 : meta.dashed ? 2 : 1} strokeDasharray={meta.dashed ? "4 3" : undefined} filter="url(#vm-shadow)" style={{ transition: "fill 0.5s" }} />
                    </g>
                    {hit && <rect x={-26} y={-26} width={52} height={52} rx={14} fill="none" stroke="#f47c6c" strokeWidth="4" className="chair-pulse" />}
                    <g transform={`rotate(${-(p.theta + t.rotation_deg)})`}>
                      {c.guest && (c.state === "confirmed" || c.state === "requested") && (
                        <text textAnchor="middle" dominantBaseline="central" y={-1} fontSize={c.member ? 13 : 14} fontWeight="800" fill={meta.text} style={{ fontFamily: "var(--head)" }}>
                          {c.member ? `+${c.member}` : initials(c.guest.name)}
                        </text>
                      )}
                      {(!c.guest || (c.state !== "confirmed" && c.state !== "requested")) && meta.glyph && (
                        <text textAnchor="middle" dominantBaseline="central" y={-1} fontSize="16" fontWeight="800" fill={meta.text}>
                          {meta.glyph}
                        </text>
                      )}
                      {/* state glyph badge */}
                      {c.guest && (c.state === "confirmed" || c.state === "requested") && (
                        <g transform="translate(15 -15)">
                          <circle r="8" fill="#ffffff" stroke={meta.back} strokeWidth="1.5" />
                          <text textAnchor="middle" dominantBaseline="central" fontSize="10" fontWeight="800" fill={meta.fill === "#39243f" ? "#1e7f4f" : "#5d3f8f"}>
                            {meta.glyph}
                          </text>
                        </g>
                      )}
                      {c.guest?.vip && (c.state === "confirmed" || c.state === "requested" || c.state === "awaiting" || c.state === "clarifying") && (
                        <g transform="translate(-15 -15)">
                          <circle r="8" fill="#f47c6c" />
                          <text textAnchor="middle" dominantBaseline="central" fontSize="10" fontWeight="800" fill="#39243f">
                            ★
                          </text>
                        </g>
                      )}
                    </g>
                  </g>
                );
              })}
            </g>
          );
        })}
          </>
        )}
      </svg>

      <div className="venue-mode no-print" role="group" aria-label="View">
        <button type="button" className={mode === "2d" ? "is-on" : ""} aria-pressed={mode === "2d"} onClick={() => setMode("2d")}>2D plan</button>
        <button type="button" className={mode === "3d" ? "is-on" : ""} aria-pressed={mode === "3d"} onClick={() => setMode("3d")}>3D view</button>
        {mode === "3d" && (
          <>
            <button type="button" onClick={() => setTheta((t) => t - 20)} aria-label="Rotate left">↺</button>
            <button type="button" onClick={() => setTheta((t) => t + 20)} aria-label="Rotate right">↻</button>
          </>
        )}
      </div>
      <div className="venue-tools no-print">
        <button type="button" onClick={() => zoom(0.8)} aria-label="Zoom in">+</button>
        <button type="button" onClick={() => zoom(1.25)} aria-label="Zoom out">−</button>
        <button type="button" onClick={() => setVb(fitNow)} aria-label="Fit to screen">⤢</button>
        {!compact && (
          <button type="button" onClick={() => setFull((f) => !f)} aria-label={full ? "Exit full screen" : "Full screen"}>
            {full ? I.close : I.expand}
          </button>
        )}
      </div>
      <span className="venue-note">{illustrative ? "Illustrative layout: not the actual venue floor plan" : venue.name ?? "Venue floor plan"}</span>
      {hover && (
        <div className="tooltip" style={{ left: Math.min(hover.x + 14, 9999), top: hover.y + 14 }} role="tooltip">
          <b>{hover.chair.guest ? hover.chair.guest.name : `${hover.chair.table_id} · seat ${hover.chair.seat_number}`}</b>
          {STATE_META[hover.chair.state].label}
          {hover.chair.guest && (
            <>
              <br />
              {hover.chair.guest.guest_id}
              {hover.chair.guest.vip ? " · VIP" : ""} · {hover.chair.member ? `Guest ${hover.chair.member} of the party` : "Primary guest"}
              {seatDiet(hover.chair.guest, hover.chair.member).length > 0 && (
                <>
                  <br />
                  {seatDiet(hover.chair.guest, hover.chair.member).map((d) => DIET_META[d]?.label ?? d).join(", ")}
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );

  const legend = (
    <ul className="vlegend" aria-label="Seat legend">
      {(closed ? (["confirmed", "vacant"] as ChairState[]) : (["requested", "awaiting", "clarifying", "released", "unassigned"] as ChairState[])).map((k) => (
        <li key={k}>
          <span className="sw" style={{ background: STATE_META[k].fill, border: `1.5px ${STATE_META[k].dashed ? "dashed" : "solid"} ${STATE_META[k].back}`, color: STATE_META[k].text }} aria-hidden="true">
            {STATE_META[k].glyph}
          </span>
          {STATE_META[k].label}
        </li>
      ))}
      <li>
        <span className="sw" style={{ background: "#f47c6c", color: "#39243f" }} aria-hidden="true">★</span>VIP
      </li>
    </ul>
  );

  if (compact) {
    return (
      <div ref={hostRef}>
        {map}
        {legend}
      </div>
    );
  }

  const tableSummary = (t: VenueTable) => {
    const tc = chairsByTable.get(t.table_id) ?? [];
    const guestsHere = new Map<string, Chair[]>();
    for (const c of tc) if (c.guest) guestsHere.set(c.guest.guest_id, [...(guestsHere.get(c.guest.guest_id) ?? []), c]);
    const planned = tc.filter((c) => c.planned).length;
    const confirmed = tc.filter((c) => c.state === "confirmed").length;
    const requested = tc.filter((c) => c.state === "requested").length;
    const dietCounts = new Map<string, number>();
    for (const c of tc) if (c.state === "confirmed" || c.state === "requested") for (const d of seatDiet(c.guest, c.member)) dietCounts.set(d, (dietCounts.get(d) ?? 0) + 1);
    return { tc, guestsHere, planned, confirmed, requested, dietCounts };
  };

  return (
    <div ref={hostRef} className={full ? "venue-full" : ""}>
      <div className="no-print" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
        <input className="input" style={{ maxWidth: 240 }} placeholder="Find a guest on the plan" aria-label="Find a guest on the plan" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" className={`chip${vipOnly ? " is-on" : ""}`} aria-pressed={vipOnly} onClick={() => setVipOnly((v) => !v)}>
          VIPs only
        </button>
        {dietTerms.length > 0 && (
          <select className="input" style={{ maxWidth: 190 }} aria-label="Filter by dietary need" value={diet} onChange={(e) => setDiet(e.target.value)}>
            <option value="">All dietary needs</option>
            {dietTerms.map((d) => (
              <option key={d} value={d}>
                {DIET_META[d]?.label ?? d}
              </option>
            ))}
          </select>
        )}
        {full && (
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => setFull(false)}>
            Exit full screen
          </button>
        )}
      </div>
      <div className="venue">
        <div>
          {map}
          {legend}
        </div>
        <aside className="vside" aria-label="Venue details">
          {selChair && selChair.guest ? (
            <div className="card">
              <div className="card-h">
                <h3>{selChair.guest.name}</h3>
                <button type="button" className="link" onClick={() => setSel(null)}>Clear</button>
              </div>
              <dl className="kv">
                <dt>Guest ID</dt><dd>{selChair.guest.guest_id}{selChair.guest.vip ? " · VIP" : ""}</dd>
                <dt>Seat</dt><dd>{selChair.table_id} · seat {selChair.seat_number}</dd>
                <dt>Role</dt><dd>{selChair.member ? `Guest ${selChair.member} of the party` : "Primary guest"}</dd>
                <dt>RSVP</dt><dd><StatusBadge status={selChair.guest.status} opted={selChair.guest.opted_out} closed={closed} /></dd>
                <dt>Dietary</dt><dd>{seatDiet(selChair.guest, selChair.member).map((d) => DIET_META[d]?.label ?? d).join(", ") || "None stated"}</dd>
                <dt>Planned</dt><dd>{selChair.planned ? "Yes, host's plan" : "Not planned here"}</dd>
                <dt>Seat state</dt><dd>{STATE_META[selChair.state].label}</dd>
              </dl>
              {onOpenGuest && <button type="button" className="btn btn-quiet btn-sm" style={{ marginTop: 10 }} onClick={() => onOpenGuest(selChair.guest!.guest_id)}>Open guest record</button>}
            </div>
          ) : selChair ? (
            <div className="card">
              <div className="card-h"><h3>{selChair.table_id} · seat {selChair.seat_number}</h3><button type="button" className="link" onClick={() => setSel(null)}>Clear</button></div>
              <p className="muted">{STATE_META[selChair.state].label}.</p>
            </div>
          ) : selTable ? (
            (() => {
              const s = tableSummary(selTable);
              return (
                <div className="card">
                  <div className="card-h"><h3>{selTable.table_label} <span className="muted small">({selTable.table_id})</span></h3><button type="button" className="link" onClick={() => setSel(null)}>Clear</button></div>
                  <dl className="kv">
                    <dt>Chairs</dt><dd>{selTable.capacity}</dd>
                    <dt>Planned by host</dt><dd>{s.planned}</dd>
                    {closed ? (
                      <>
                        <dt>Confirmed</dt><dd>{s.confirmed}</dd>
                        <dt>Vacant</dt><dd>{selTable.capacity - s.confirmed}</dd>
                      </>
                    ) : (
                      <>
                        <dt>Provisional requests</dt><dd>{s.requested}</dd>
                        <dt>Confirmed</dt><dd>None until the window closes</dd>
                      </>
                    )}
                  </dl>
                  <h4 style={{ margin: "12px 0 6px", fontSize: 12.5 }}>Guests</h4>
                  <ul className="list">
                    {[...s.guestsHere.entries()].map(([id, cs]) => (
                      <li key={id} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <button type="button" className="link" onClick={() => onOpenGuest?.(id)}>{cs[0].guest!.name}</button>
                        <StatusBadge status={cs[0].guest!.status} opted={cs[0].guest!.opted_out} closed={closed} />
                      </li>
                    ))}
                    {s.guestsHere.size === 0 && <li className="muted">No guests planned or seated here.</li>}
                  </ul>
                  {s.dietCounts.size > 0 && (
                    <>
                      <h4 style={{ margin: "12px 0 6px", fontSize: 12.5 }}>Dietary at this table</h4>
                      <div className="chips">
                        {[...s.dietCounts.entries()].map(([d, n]) => (
                          <Badge key={d} tone={DIET_META[d]?.group === "allergy" ? "bad" : "iris"}>{DIET_META[d]?.label ?? d} · {n}</Badge>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="card">
              <div className="card-h"><h3>Tables</h3><p>{venue.tables.length} · {chairs.length} chairs</p></div>
              <ul className="list">
                {venue.tables.map((t) => {
                  const s = tableSummary(t);
                  const used = closed ? s.confirmed : s.requested;
                  return (
                    <li key={t.table_id}>
                      <button type="button" className="link" style={{ width: "100%", textAlign: "left" }} onClick={() => setSel({ kind: "table", id: t.table_id })}>
                        <span style={{ display: "flex", justifyContent: "space-between" }}><b>{t.table_label}</b><span className="muted">{used}/{t.capacity} {closed ? "confirmed" : "requested"}</span></span>
                        <span className="bar" style={{ display: "block", marginTop: 5 }}><span style={{ width: `${(used / t.capacity) * 100}%` }} /></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {waitlisted.length > 0 && (
            <div className="card">
              <div className="card-h"><h3>Waitlist</h3><p>Not on the floor plan</p></div>
              <ul className="list">
                {waitlisted.map((w) => (
                  <li key={w.guest_id} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <button type="button" className="link" onClick={() => onOpenGuest?.(w.guest_id)}>{w.name}</button>
                    <Badge tone="warn">Party of {w.size}</Badge>
                  </li>
                ))}
              </ul>
              <p className="muted small" style={{ marginTop: 8 }}>No chair is held for a waitlisted party.</p>
            </div>
          )}
          {placeEx.length > 0 && (
            <div className="card">
              <div className="card-h"><h3>Seating placement exceptions</h3></div>
              <p className="muted small">These guests are attending but could not be seated together. Their attendance is unchanged.</p>
              <ul className="list" style={{ marginTop: 8 }}>
                {placeEx.map((e) => (
                  <li key={e.guest_id}><b>{guests.find((g) => g.guest_id === e.guest_id)?.name ?? e.guest_id}</b> · {plural(e.size, "seat")}<br /><span className="muted small">{e.detail}</span></li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
