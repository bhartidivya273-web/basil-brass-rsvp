"use client";

import { useEffect, useState } from "react";

export type Slice = { key: string; label: string; n: number; color: string; filter?: string };

/** A donut of where every guest stands. Segments grow in once, softly; the centre says what is counted. */
export function Donut({ slices, total, centre }: { slices: Slice[]; total: number; centre: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const R = 56;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <svg viewBox="0 0 150 150" width="150" height="150" role="img" aria-label={`${total} ${centre}: ${slices.filter((s) => s.n > 0).map((s) => `${s.n} ${s.label}`).join(", ")}`} style={{ flex: "none" }}>
      <circle cx="75" cy="75" r={R} fill="none" stroke="#f0e6e0" strokeWidth="18" />
      {slices
        .filter((s) => s.n > 0)
        .map((s) => {
          const len = (s.n / Math.max(1, total)) * C;
          const el = (
            <circle key={s.key} cx="75" cy="75" r={R} fill="none" stroke={s.color} strokeWidth="18" strokeDasharray={`${ready ? Math.max(0, len - 2) : 0} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 75 75)" style={{ transition: "stroke-dasharray 0.8s cubic-bezier(0.22, 1, 0.36, 1)" }} />
          );
          offset += len;
          return el;
        })}
      <text x="75" y="76" textAnchor="middle" fontSize="30" fontWeight="800" fill="#39243f" style={{ fontFamily: "var(--head)" }}>{total}</text>
      <text x="75" y="95" textAnchor="middle" fontSize="11" fontWeight="600" fill="#76627b" style={{ fontFamily: "var(--head)" }}>{centre}</text>
    </svg>
  );
}

/** Requested seats against capacity, with any excess drawn past the edge so it is never hidden. */
export function CapacityGauge({ requested, capacity, closed, allocated }: { requested: number; capacity: number; closed: boolean; allocated: number }) {
  const max = Math.max(capacity, requested, 1);
  const used = closed ? allocated : Math.min(requested, capacity);
  const over = closed ? 0 : Math.max(0, requested - capacity);
  return (
    <div>
      <div style={{ position: "relative", height: 14, borderRadius: 8, background: "#f0e6e0" }} role="img" aria-label={closed ? `${allocated} of ${capacity} seats allocated` : `${requested} seats requested for ${capacity}`}>
        <div style={{ position: "absolute", inset: "0 auto 0 0", width: `${(used / max) * 100}%`, borderRadius: 8, background: closed ? "#1e7f4f" : "#8a68bd", transition: "width 0.7s cubic-bezier(0.22,1,0.36,1)" }} />
        {over > 0 && <div style={{ position: "absolute", top: 0, bottom: 0, left: `${(capacity / max) * 100}%`, width: `${(over / max) * 100}%`, borderRadius: "0 8px 8px 0", background: "repeating-linear-gradient(45deg,#f47c6c,#f47c6c 5px,#f9b3a8 5px,#f9b3a8 10px)" }} />}
        <div style={{ position: "absolute", top: -4, bottom: -4, left: `${(capacity / max) * 100}%`, width: 2, background: "#39243f" }} aria-hidden="true" />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 12.5 }} className="muted">
        <span>0</span>
        <span>
          Capacity {capacity}
          {over > 0 ? ` · ${over} over` : ""}
        </span>
      </div>
    </div>
  );
}
