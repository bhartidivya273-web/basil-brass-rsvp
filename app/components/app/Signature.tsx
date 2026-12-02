"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Centrepiece, PlaceSetting } from "./Flora";

/**
 * The product in five seconds: an invitation goes out, a reply comes back in the guest's own
 * words, the words that matter are picked out, they become structured facts, and chairs fill
 * around a dressed table until one headcount is left. Illustrative (made-up guests). Coral marks
 * the motion that is the product at work. Skippable, replayable, static under reduced motion.
 */

const EASE = [0.22, 1, 0.36, 1] as const;
const CHAIRS = [0, 1, 2, 3, 4, 5].map((i) => {
  const a = ((-90 + i * 60) * Math.PI) / 180;
  return { x: 400 + 82 * Math.cos(a), y: 232 + 82 * Math.sin(a), r: (a * 180) / Math.PI - 90, a: (a * 180) / Math.PI };
});

export default function Signature({ loop = false, label = true, dark = false }: { loop?: boolean; label?: boolean; dark?: boolean }) {
  const reduced = !!useReducedMotion();
  const [phase, setPhase] = useState(reduced ? 6 : 0);
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (reduced) {
      setPhase(6);
      return;
    }
    setPhase(0);
    const at: [number, number][] = [[1, 250], [2, 1100], [3, 2000], [4, 2800], [5, 3500], [6, 4400]];
    const timers = at.map(([p, ms]) => setTimeout(() => setPhase(p), ms));
    if (loop) timers.push(setTimeout(() => setRun((n) => n + 1), 9000));
    return () => timers.forEach(clearTimeout);
  }, [run, reduced, loop]);

  const c = dark
    ? { frame: "#2f1c35", frameStroke: "rgba(201,181,232,0.28)", panel: "#3b2542", card: "#fff8f3", cardStroke: "#e2d4cb", text: "#39243f", sub: "#d9c9ec", chair: "#5a4262", chairStroke: "#8b72a0", num: "#fff8f3" }
    : { frame: "#ffffff", frameStroke: "#eadfd8", panel: "#f7eee8", card: "#ffffff", cardStroke: "#d9cac1", text: "#39243f", sub: "#76627b", chair: "#ffffff", chairStroke: "#d6c8bf", num: "#39243f" };
  const seated = (i: number) => phase >= 5 && i < 2;

  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox="0 0 580 410" width="100%" role="img" aria-label="An invitation is sent, a guest replies, the reply is turned into structured information, and chairs at a dressed table fill to give one headcount.">
        <rect x="0" y="0" width="580" height="410" rx="22" fill={c.frame} stroke={c.frameStroke} />
        <rect x="14" y="14" width="552" height="382" rx="15" fill={c.panel} />
        {dark && <circle cx="470" cy="70" r="120" fill="#c9b5e8" fillOpacity="0.07" />}

        {/* 1. the invitation */}
        <motion.g initial={false} animate={{ opacity: phase >= 1 ? 1 : 0, y: phase >= 1 ? 0 : -14 }} transition={{ duration: 0.55, ease: EASE }}>
          <rect x="44" y="44" width="116" height="78" rx="9" fill={c.card} stroke={c.cardStroke} />
          <path d="M44 53 L102 92 L160 53" fill="none" stroke="#8a68bd" strokeWidth="2.4" strokeLinejoin="round" />
          <circle cx="102" cy="92" r="9" fill="#f47c6c" />
          <text x="102" y="138" textAnchor="middle" fontSize="12" fontWeight="700" fill={c.sub} style={{ fontFamily: "var(--head)" }}>Invitation</text>
        </motion.g>

        {/* 2. the reply, in the guest's own words */}
        <motion.g initial={false} animate={{ opacity: phase >= 2 ? 1 : 0, x: phase >= 2 ? 0 : -24 }} transition={{ duration: 0.6, ease: EASE }}>
          <rect x="44" y="166" width="240" height="86" rx="12" fill={c.card} stroke={c.cardStroke} />
          <text x="60" y="194" fontSize="14.5" fill={c.text} style={{ fontFamily: "var(--sans)" }}>“Yes! I&apos;m coming with my wife</text>
          <text x="60" y="216" fontSize="14.5" fill={c.text} style={{ fontFamily: "var(--sans)" }}>— I&apos;m vegetarian, she&apos;s vegan.”</text>
          {[
            { x: 125, y: 180, w: 121, c: "#c9b5e8" },
            { x: 98, y: 202, w: 80, c: "#f47c6c" },
            { x: 213, y: 202, w: 52, c: "#f47c6c" },
          ].map((h, i) => (
            <motion.rect key={i} x={h.x} y={h.y} height="21" rx="5" fill={h.c} initial={false} animate={{ width: phase >= 3 ? h.w : 0, opacity: h.c === "#c9b5e8" ? 0.55 : 0.28 }} transition={{ duration: 0.45, delay: i * 0.18, ease: EASE }} />
          ))}
        </motion.g>

        {/* 4. structured facts */}
        <motion.g initial={false} animate={{ opacity: phase >= 4 ? 1 : 0, y: phase >= 4 ? 0 : 10 }} transition={{ duration: 0.5, ease: EASE }}>
          {[
            ["Attending", "#176b42"],
            ["Party of 2", "#8a68bd"],
            ["Vegetarian + vegan", "#f47c6c"],
          ].map(([t, col], i) => (
            <g key={t} transform={`translate(44 ${272 + i * 30})`}>
              <rect width={t.length * 7.4 + 30} height="24" rx="12" fill={c.card} stroke={col} strokeWidth="1.6" />
              <circle cx="13" cy="12" r="4" fill={col} />
              <text x="24" y="16.5" fontSize="12.5" fontWeight="700" fill={c.text} style={{ fontFamily: "var(--head)" }}>{t}</text>
            </g>
          ))}
          <text x="44" y="380" fontSize="11" fontWeight="700" fill={c.sub} style={{ fontFamily: "var(--head)", letterSpacing: "0.08em" }}>FIXED RULES DECIDE THE SEATS</text>
        </motion.g>

        {/* 5. the dressed table fills */}
        <g>
          <circle cx="400" cy="232" r="58" fill="#fff8f3" stroke="#e2d4cb" strokeWidth="2" />
          <circle cx="400" cy="232" r="40" fill="none" stroke="#efe4dd" strokeWidth="2" />
          {CHAIRS.map((ch, i) => (
            <g key={`p${i}`} transform={`translate(${400 + 40 * Math.cos((ch.a * Math.PI) / 180)} ${232 + 40 * Math.sin((ch.a * Math.PI) / 180)}) rotate(${ch.r})`}>
              <PlaceSetting s={0.62} />
            </g>
          ))}
          <g transform="translate(400 232)"><Centrepiece r={14} /></g>
          {CHAIRS.map((ch, i) => (
            <g key={i} transform={`translate(${ch.x} ${ch.y}) rotate(${ch.r})`}>
              <rect x="-14" y="8" width="28" height="7" rx="3.5" fill={seated(i) ? "#d9553f" : c.chairStroke} />
              <motion.rect x="-13" y="-13" width="26" height="23" rx="8" initial={false} animate={{ fill: seated(i) ? "#f47c6c" : c.chair }} transition={{ duration: 0.5, delay: seated(i) ? i * 0.35 : 0 }} stroke={seated(i) ? "#d9553f" : c.chairStroke} strokeWidth="1.5" strokeDasharray={seated(i) ? undefined : "3 2"} />
              {seated(i) && (
                <g transform={`rotate(${-ch.r})`}>
                  <motion.text initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.35 + 0.2 }} textAnchor="middle" dominantBaseline="central" fontSize="10" fontWeight="800" fill="#39243f" style={{ fontFamily: "var(--head)" }}>
                    {i === 0 ? "NJ" : "+1"}
                  </motion.text>
                </g>
              )}
            </g>
          ))}
        </g>

        {/* 6. the headcount */}
        <motion.g initial={false} animate={{ opacity: phase >= 6 ? 1 : 0, y: phase >= 6 ? 0 : 8 }} transition={{ duration: 0.6, ease: EASE }}>
          <text x="400" y="352" textAnchor="middle" fontSize="40" fontWeight="800" fill={c.num} style={{ fontFamily: "var(--head)" }}>2</text>
          <text x="400" y="374" textAnchor="middle" fontSize="11.5" fontWeight="700" fill={c.sub} style={{ fontFamily: "var(--head)", letterSpacing: "0.06em" }}>CONFIRMED OF 6 SEATS</text>
        </motion.g>

        {/* the thread between the steps */}
        <motion.path d="M160 100 C 220 100 236 150 284 172 M 272 252 C 330 266 346 262 342 240" fill="none" stroke="#f47c6c" strokeWidth="2" strokeDasharray="3 6" strokeLinecap="round" initial={false} animate={{ opacity: phase >= 2 ? 0.85 : 0 }} />
      </svg>
      {label && (
        <figcaption className="small" style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 6, color: dark ? "#d9c9ec" : "var(--ink-3)" }}>
          <span>Illustrative: made-up guest and reply.</span>
          {!reduced && (
            <button type="button" className="link" style={{ color: dark ? "#f9b3a8" : undefined }} onClick={() => setRun((n) => n + 1)} disabled={phase > 0 && phase < 6}>
              Replay
            </button>
          )}
        </figcaption>
      )}
    </figure>
  );
}
