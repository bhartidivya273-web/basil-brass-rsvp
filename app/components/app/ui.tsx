"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { KIND_LABEL } from "@/lib/controlRoom";

/** Shared pieces: icons, status wording, time formats. One place, so every screen says the same thing. */

const base = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

export const I = {
  plus: (<svg {...base}><path d="M12 5v14M5 12h14" /></svg>),
  home: (<svg {...base}><path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-5h-6v5H5a1 1 0 0 1-1-1Z" /></svg>),
  command: (<svg {...base}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></svg>),
  guests: (<svg {...base}><circle cx="9" cy="8" r="3.2" /><path d="M3 19c0-3.2 2.7-5.2 6-5.2s6 2 6 5.2" /><path d="M16 5.2a3 3 0 0 1 0 5.6M18 14.2c1.8.7 3 2.4 3 4.8" /></svg>),
  venue: (<svg {...base}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="12" r="2.6" /><circle cx="16" cy="12" r="2.6" /></svg>),
  diet: (<svg {...base}><path d="M12 20c-4.5 0-7-3-7-6.5C5 10 8 8 12 8s7 2 7 5.5S16.5 20 12 20Z" /><path d="M12 8c0-2 1-3.5 3-4" /></svg>),
  mail: (<svg {...base}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 7 8.5 6 8.5-6" /></svg>),
  activity: (<svg {...base}><path d="M3 12h4l3-7 4 14 3-7h4" /></svg>),
  report: (<svg {...base}><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5Z" /><path d="M14 3.5V8h4M9 12.5h6M9 16h6" /></svg>),
  how: (<svg {...base}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.2M12 7.8v.1" /></svg>),
  upload: (<svg {...base}><path d="M12 16V4m0 0-4 4m4-4 4 4" /><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></svg>),
  close: (<svg {...base}><path d="M6 6l12 12M18 6 6 18" /></svg>),
  collapse: (<svg {...base}><path d="m15 6-6 6 6 6" /></svg>),
  expand: (<svg {...base}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>),
  play: (<svg {...base}><path d="M7 5v14l11-7Z" /></svg>),
  pause: (<svg {...base}><path d="M8 5v14M16 5v14" /></svg>),
  reset: (<svg {...base}><path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4" /></svg>),
  check: (<svg {...base}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>),
  star: (<svg {...base}><path d="m12 4 2.4 5 5.6.7-4.1 3.8 1.1 5.5L12 16.3 7 19l1.1-5.5L4 9.7 9.6 9Z" /></svg>),
  print: (<svg {...base}><path d="M7 9V4h10v5M7 17H5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-2M7 14h10v6H7Z" /></svg>),
};

export type Tone = "ok" | "warn" | "bad" | "info" | "iris" | "dark" | "coral" | "grey";

export function Badge({ tone = "grey", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge ${tone === "grey" ? "" : `badge-${tone}`}`} title={title}>
      {children}
    </span>
  );
}

/** One wording for every status. Positive intent is never presented as final attendance. */
export function statusInfo(status: string, opted: boolean, closed: boolean): { label: string; tone: Tone; hint: string } {
  if (opted) return { label: "Opted out", tone: "dark", hint: "Asked not to be contacted. Never emailed again." };
  switch (status) {
    case "INVITED":
      return { label: "Awaiting reply", tone: "grey", hint: "Invited; no reply yet." };
    case "CLARIFYING":
      return { label: "Clarification required", tone: "info", hint: "The reply was unclear. One clarifying email was sent." };
    case "ACCEPTED":
      return { label: closed ? "Said yes" : "Positive RSVP", tone: "iris", hint: "Intends to attend. Not a confirmed seat until the window closes." };
    case "ATTENDING":
      return { label: "Attending", tone: "ok", hint: "Seats confirmed by the allocation rules." };
    case "WAITLISTED":
      return { label: "Waitlisted", tone: "warn", hint: "The party did not fit. No seat is held." };
    case "DECLINED":
      return { label: "Declined", tone: "bad", hint: "Not attending." };
    case "NO_REPLY":
      return { label: "No reply", tone: "grey", hint: "Never replied. Not counted." };
    default:
      return { label: status, tone: "grey", hint: "" };
  }
}

export function StatusBadge({ status, opted = false, closed = false }: { status: string; opted?: boolean; closed?: boolean }) {
  const s = statusInfo(status, opted, closed);
  return (
    <Badge tone={s.tone} title={s.hint}>
      {s.label}
    </Badge>
  );
}

const T = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
const D = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
export const clock = (iso: string | Date | null) => (iso ? T.format(new Date(iso)).replace(/\b(am|pm)\b/i, (m) => m.toLowerCase()) : "–");
export const dayTime = (iso: string | Date | null) => (iso ? `${D.format(new Date(iso))}, ${clock(iso)}` : "–");

export function remaining(ms: number): string {
  const m = Math.max(0, Math.ceil(ms / 60_000));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const kindLabel = (k: string) => KIND_LABEL[k] ?? k;

export const TONE_COLOR: Record<string, string> = {
  attending: "#1e7f4f",
  positive: "#8a68bd",
  waiting: "#a08fa3",
  clarifying: "#2456b8",
  declined: "#b3261e",
  waitlisted: "#c98100",
  noreply: "#d9cac1",
};

export function Metric({ label, value, of, caption, onClick, risk }: { label: string; value: ReactNode; of?: ReactNode; caption?: ReactNode; onClick?: () => void; risk?: boolean }) {
  const inner = (
    <>
      <span className="metric-l">{label}</span>
      <span className="metric-n">
        <CountUp value={value} />
        {of !== undefined && <small> / {of}</small>}
      </span>
      {caption && <span className="metric-c">{caption}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className={`metric${risk ? " is-risk" : ""}`} onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div className={`metric${risk ? " is-risk" : ""}`}>{inner}</div>
  );
}

/** A number that counts up to its value when it first appears, and eases to each new value. Instant under reduced motion. */
export function useCount(target: number, duration = 700): number {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? target : 0);
  const from = useRef(reduced ? target : 0);
  useEffect(() => {
    if (reduced) {
      setShown(target);
      from.current = target;
      return;
    }
    const start = from.current;
    if (start === target) {
      setShown(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / duration);
      setShown(Math.round(start + (target - start) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      from.current = target;
    };
  }, [target, duration, reduced]);
  return shown;
}

/** "14", "90%" and similar: counts the digits, keeps the rest. Anything else is shown as is. */
export function CountUp({ value }: { value: ReactNode }) {
  const m = typeof value === "string" || typeof value === "number" ? /^(\d+)(.*)$/.exec(String(value)) : null;
  const n = useCount(m ? Number(m[1]) : 0);
  return <>{m ? `${n}${m[2]}` : value}</>;
}

/** Text that eases in softly each time it changes (a countdown line, the next action). */
export function FadeText({ children }: { children: string }) {
  const reduced = useReducedMotion();
  return (
    <motion.span key={children} initial={reduced ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} style={{ display: "inline-block" }}>
      {children}
    </motion.span>
  );
}

/** A heading whose words rise in one after another. Very light: about a third of a second in all. */
export function Words({ text }: { text: string }) {
  const reduced = useReducedMotion();
  if (reduced) return <>{text}</>;
  return (
    <>
      {text.split(" ").map((w, i) => (
        <motion.span key={`${w}-${i}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: i * 0.05, ease: [0.22, 1, 0.36, 1] }} style={{ display: "inline-block", marginRight: "0.28em" }}>
          {w}
        </motion.span>
      ))}
    </>
  );
}

/** Types a short line out, a few letters at a time. Shows the whole line at once under reduced motion. */
export function Typed({ text, speed = 16 }: { text: string; speed?: number }) {
  const reduced = useReducedMotion();
  const [n, setN] = useState(reduced ? text.length : 0);
  useEffect(() => {
    if (reduced) {
      setN(text.length);
      return;
    }
    setN(0);
    const id = setInterval(() => setN((k) => (k >= text.length ? (clearInterval(id), k) : k + 2)), speed);
    return () => clearInterval(id);
  }, [text, speed, reduced]);
  return <span aria-label={text}>{text.slice(0, n)}<span aria-hidden="true" style={{ opacity: n < text.length ? 0.5 : 0 }}>▍</span></span>;
}
