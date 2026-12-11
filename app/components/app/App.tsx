"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runSandbox, type SandboxConfig } from "@/lib/sandbox";
import { SAMPLE_CONFIG } from "@/lib/sampleScenario";
import { liveToView, sandboxToView, type EventView } from "@/lib/view";
import type { ControlResponse, TickSummary } from "../types";
import Activity from "./Activity";
import Comms from "./Comms";
import Command, { type Page } from "./Command";
import CreateEvent from "./CreateEvent";
import Dietary from "./Dietary";
import Directory, { GuestDrawer, type FilterKey } from "./Directory";
import Final from "./Final";
import How from "./How";
import Venue from "./Venue";
import Welcome from "./Welcome";
import { Badge, FadeText, I, Words, clock, plural, remaining } from "./ui";

const TITLES: Record<Page, { t: string; d: string }> = {
  create: { t: "Create event", d: "Upload your guest list, review what was read, then launch the invitations." },
  command: { t: "Command centre", d: "What is happening right now, who is coming, and what needs you." },
  guests: { t: "Guest directory", d: "Every guest, their reply, and the decision the rules made." },
  venue: { t: "Venue and seating", d: "Tables, chairs and who sits where." },
  dietary: { t: "Dietary needs", d: "Counted per person, including the guests they bring." },
  comms: { t: "Communications", d: "Every email sent and every reply received, by guest." },
  activity: { t: "Event activity", d: "The automation, step by step." },
  final: { t: "Final headcount", d: "The reliable number, reconciled, ready for the host." },
  how: { t: "How it works", d: "Four steps, and what AI does and does not do." },
};

const NAV: { label: string; items: { page: Page; icon: React.ReactNode; badge?: (v: EventView | null) => { n: number | string; warn?: boolean } | null }[] }[] = [
  { label: "Prepare", items: [{ page: "create", icon: I.plus }] },
  {
    label: "Monitor",
    items: [
      { page: "command", icon: I.command, badge: (v) => (v && v.attention.some((a) => a.tone === "warn") ? { n: v.attention.filter((a) => a.tone === "warn").length, warn: true } : null) },
      { page: "guests", icon: I.guests, badge: (v) => (v ? { n: v.guests.length } : null) },
      { page: "venue", icon: I.venue },
      { page: "dietary", icon: I.diet },
      { page: "comms", icon: I.mail, badge: (v) => (v ? { n: v.messages.length } : null) },
      { page: "activity", icon: I.activity },
    ],
  },
  { label: "Close", items: [{ page: "final", icon: I.report, badge: (v) => (v?.event.closed ? { n: "Ready" } : null) }] },
];

function useNow(ms: number): Date {
  const [n, setN] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setN(new Date()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return n;
}

/** How often an open live page checks for replies and updates itself. */
const AUTO_CHECK_MS = 15_000;

export default function App() {
  const [page, setPage] = useState<Page>("command");
  const [collapsed, setCollapsed] = useState(false);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [drawer, setDrawer] = useState<string | null>(null);

  // Sandbox (sample) mode: isolated from live data, runs on a simulated clock.
  const [cfg, setCfg] = useState<SandboxConfig | null>(null);
  const [minute, setMinute] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [base, setBase] = useState<Date>(() => new Date());
  // Live mode: the saved event, read on request and then refreshed.
  const [control, setControl] = useState<ControlResponse | null>(null);
  const [liveError, setLiveError] = useState("");
  const [liveBusy, setLiveBusy] = useState<"" | "load" | "check">("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [tick, setTick] = useState<TickSummary | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const lastStatus = useRef<Map<string, string>>(new Map());
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const now = useNow(15_000);

  const sandbox = useMemo(() => (cfg ? runSandbox(cfg, minute, base) : null), [cfg, minute, base]);
  const view: EventView | null = useMemo(() => (sandbox ? sandboxToView(sandbox) : control ? liveToView(control, now) : null), [sandbox, control, now]);

  const go = useCallback((p: Page, f?: FilterKey) => {
    setPage(p);
    if (f) setFilter(f);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  // Sandbox clock
  const eventMinutes = useMemo(() => {
    if (!cfg) return [] as number[];
    const W = cfg.event.rsvp_window_minutes;
    const s = new Set<number>([0, W, W + 1]);
    cfg.replies.forEach((r) => s.add(r.minutes_after_first_email));
    for (let k = 1; k <= 2; k++) if (cfg.event.reminder_gap_minutes * k < W) s.add(cfg.event.reminder_gap_minutes * k);
    return [...s].sort((a, b) => a - b);
  }, [cfg]);
  const endMinute = sandbox?.endMinute ?? 0;

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setMinute((m) => (m + 1 > endMinute ? m : m + 1)), 650);
    return () => clearInterval(id);
  }, [playing, endMinute]);
  useEffect(() => {
    if (playing && minute >= endMinute) setPlaying(false);
  }, [playing, minute, endMinute]);
  const wasClosed = useRef(false);
  useEffect(() => {
    const closed = !!sandbox?.closed;
    if (closed && !wasClosed.current && playing) go("final");
    wasClosed.current = closed;
  }, [sandbox?.closed, playing, go]);

  function startSandbox(c: SandboxConfig, to: Page = "command") {
    setControl(null);
    setCfg(c);
    setBase(new Date());
    setMinute(0);
    setPlaying(false);
    setDrawer(null);
    setFilter("all");
    go(to);
  }
  const exitSandbox = () => {
    setCfg(null);
    setPlaying(false);
    setPage("command");
  };

  // Live
  // quiet: a background update, so no busy state on the buttons.
  const loadLive = useCallback(async (quiet = false) => {
    if (!quiet) setLiveBusy("load");
    setLiveError("");
    try {
      const r = await fetch("/api/control", { cache: "no-store" });
      const j = (await r.json()) as ControlResponse;
      if (!j.ok || !j.event) {
        setControl(null);
        setLiveError(j.ok ? "There is no running event yet. Create one to get started." : (j.error ?? "Your event couldn't load."));
        return false;
      }
      const prev = lastStatus.current;
      const moved = new Set<string>();
      if (prev.size) for (const g of j.guests) if (prev.get(g.guest_id) !== g.status) moved.add(g.guest_id);
      lastStatus.current = new Map(j.guests.map((g) => [g.guest_id, g.status]));
      setChanged(moved);
      setControl(j);
      setUpdatedAt(new Date());
      return true;
    } catch {
      setLiveError("Your event couldn't load. Check your connection and try again.");
      return false;
    } finally {
      if (!quiet) setLiveBusy("");
    }
  }, []);

  // Automatic: while a live event is open, the page itself asks the server to read new replies
  // every AUTO_CHECK_MS and then shows the result, so nobody has to press a button or reload.
  // The server allows one check per 30 s under a lock, so extra tabs never double-process.
  // It stops asking once the Final headcount is sent; the 2-minute cron covers a closed tab.
  const finalSentRef = useRef(false);
  finalSentRef.current = !!control?.event?.final_sent;
  const isLive = !!control && !cfg;
  useEffect(() => {
    if (!isLive) return;
    let running = false;
    const step = async () => {
      if (running || document.hidden) return;
      running = true;
      try {
        if (!finalSentRef.current) {
          try {
            const r = await fetch("/api/tick", { method: "POST" });
            const t = (await r.json()) as TickSummary;
            if (t.ran) setTick(t);
          } catch {
            // The next round, or the cron, tries again.
          }
        }
        await loadLive(true);
      } finally {
        running = false;
      }
    };
    void step();
    timer.current = setInterval(() => void step(), AUTO_CHECK_MS);
    const onShow = () => {
      if (!document.hidden) void step();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      if (timer.current) clearInterval(timer.current);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [isLive, loadLive]);

  async function openLive() {
    setCfg(null);
    if (await loadLive()) go("command");
  }

  async function check() {
    if (cfg) return;
    setLiveBusy("check");
    try {
      setTick((await (await fetch("/api/tick", { method: "POST" })).json()) as TickSummary);
      await loadLive();
    } catch {
      setLiveError("Replies couldn't be checked just now. Try again in a moment.");
    } finally {
      setLiveBusy("");
    }
  }

  const mode = cfg ? "sandbox" : control ? "live" : "none";
  const closed = !!view?.event.closed;
  const stage = !view ? 1 : closed ? 3 : 2;
  const closes = view ? new Date(view.event.closes_at) : null;
  const left = closes ? (sandbox ? (sandbox.windowMinutes - sandbox.minute) * 60_000 : closes.getTime() - now.getTime()) : 0;
  const title = TITLES[page];

  function body() {
    if (page === "how") return <How />;
    if (page === "create") return null; // CreateEvent is kept mounted below
    if (!view) {
      if (page === "command") return <Welcome onCreate={() => go("create")} onSample={() => startSandbox(SAMPLE_CONFIG)} onHow={() => go("how")} />;
      return (
        <div className="card"><div className="empty"><h2>No event yet</h2><p>Create an event, or explore a sample event, to see this page filled in.</p>
          <div className="cta"><button type="button" className="btn btn-primary" onClick={() => go("create")}>Create an event</button><button type="button" className="btn btn-quiet" onClick={() => startSandbox(SAMPLE_CONFIG, page)}>Explore a sample event</button></div></div></div>
      );
    }
    switch (page) {
      case "command":
        return <Command view={view} go={go} openGuest={setDrawer} />;
      case "guests":
        return <Directory view={view} filter={filter} setFilter={setFilter} onOpen={setDrawer} changed={changed} />;
      case "venue":
        return <Venue view={view} openGuest={setDrawer} />;
      case "dietary":
        return <Dietary view={view} openGuest={setDrawer} />;
      case "comms":
        return <Comms view={view} openGuest={setDrawer} />;
      case "activity":
        return <Activity view={view} />;
      case "final":
        return <Final view={view} openGuest={setDrawer} />;
      default:
        return null;
    }
  }

  const showCreate = page === "create" || (page === "command" && !view);

  return (
    <div className={`app${collapsed ? " is-collapsed" : ""}`}>
      <a className="skip" href="#main">Skip to the content</a>
      <aside className="side" aria-label="Primary">
        <button type="button" className="brand" onClick={() => go("command")} aria-label="Basil and Brass Events, home">
          <span className="brand-mark" aria-hidden="true">B&amp;B</span>
          <span className="brand-name">Basil &amp; Brass<span>Events</span></span>
        </button>
        {NAV.map((g) => (
          <div key={g.label} className="nav-group" role="group" aria-label={g.label}>
            <p className="nav-label">{g.label}</p>
            {g.items.map((it) => {
              const b = it.badge?.(view);
              return (
                <button key={it.page} type="button" className={`navi${page === it.page ? " is-on" : ""}`} aria-current={page === it.page ? "page" : undefined} title={TITLES[it.page].t} onClick={() => go(it.page)}>
                  {it.icon}
                  <span className="navi-l">{TITLES[it.page].t}</span>
                  {b && <span className={`navi-badge${b.warn ? " is-warn" : ""}`}>{b.n}</span>}
                </button>
              );
            })}
          </div>
        ))}
        <div className="side-foot">
          <button type="button" className={`navi${page === "how" ? " is-on" : ""}`} aria-current={page === "how" ? "page" : undefined} onClick={() => go("how")}>{I.how}<span className="navi-l">How it works</span></button>
          <button type="button" className="navi" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}>
            <span style={{ transform: collapsed ? "rotate(180deg)" : undefined, display: "grid" }}>{I.collapse}</span><span className="navi-l">Collapse</span>
          </button>
          <p className="side-note">Talks to guests and the host only. Never to the caterer.</p>
        </div>
      </aside>

      <div className="main">
        <header className="hdr">
          <div className="hdr-id">
            <div className="hdr-title">
              {view ? view.event.name : "Basil & Brass Events"}
              {view && <span className="muted small" style={{ fontWeight: 500 }}>{view.event.event_id}</span>}
              {mode === "sandbox" && <span className="badge mode-sample">Sample data</span>}
              {mode === "live" && <Badge tone="ok"><span className="dot" aria-hidden="true" /> Live</Badge>}
              {view && <Badge tone={closed ? "dark" : "iris"}>Stage {stage} of 3 · {closed ? "Close" : "Monitor"}</Badge>}
            </div>
            <div className="hdr-sub">
              {view ? [view.event.venue_name, view.event.event_type, view.event.event_start_local ? `Event: ${view.event.event_start_local}` : null].filter(Boolean).join(" · ") || "RSVP in progress" : "Stage 1 of 3 · Prepare. Upload a guest list, or explore a sample event."}
              {view?.nextAction && !closed ? <> · Next: <FadeText>{view.nextAction}</FadeText></> : null}
            </div>
          </div>
          <div className="hdr-right">
            {view && (
              <div className="countdown" aria-live="polite">
                <b><FadeText>{closed ? "Closed" : left > 0 ? remaining(left) : "Closing"}</FadeText></b>
                <span>{closed ? "Final headcount ready" : sandbox ? `Simulated clock · +${sandbox.minute} of ${sandbox.windowMinutes} min` : `RSVP closes ${clock(view.event.closes_at)}`}</span>
              </div>
            )}
            {mode === "live" && (
              <>
                <span className="muted small" aria-live="polite">
                  {closed && control?.event?.final_sent ? "Final headcount sent" : "Updates automatically"}
                  {updatedAt ? ` · ${clock(updatedAt)}` : ""}
                </span>
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => void check()} disabled={liveBusy !== ""} title="Optional: replies are checked automatically">{liveBusy === "check" ? "Checking…" : "Check now"}</button>
              </>
            )}
            {mode === "none" && <button type="button" className="btn btn-quiet btn-sm" onClick={() => void openLive()} disabled={liveBusy !== ""}>{liveBusy === "load" ? "Loading…" : "Open the running event"}</button>}
            {mode === "sandbox" && <button type="button" className="btn btn-quiet btn-sm" onClick={exitSandbox}>Exit sample</button>}
          </div>
        </header>

        <main id="main" className="page">
          {mode === "sandbox" && sandbox && (
            <div className="demo no-print" role="group" aria-label="Sample event controls">
              <b>Sample event</b>
              <button type="button" className="btn btn-dark btn-sm" onClick={() => setPlaying((p) => !p)} disabled={minute >= endMinute && !playing}>{playing ? <>{I.pause} Pause</> : <>{I.play} {minute === 0 ? "Start demo" : "Play"}</>}</button>
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => { setPlaying(false); const n = eventMinutes.find((m) => m > minute); if (n !== undefined) setMinute(n); }} disabled={minute >= endMinute}>Next event</button>
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => setMinute((m) => Math.min(endMinute, m + 5))} disabled={minute >= endMinute}>+5 min</button>
              <input className="demo-range" type="range" min={0} max={endMinute} step={1} value={minute} onChange={(e) => { setPlaying(false); setMinute(Number(e.target.value)); }} aria-label="Simulated time in minutes" />
              <span className="num">+{minute} min</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setPlaying(false); setMinute(0); }}>{I.reset} Reset</button>
              <span className="muted small" style={{ flexBasis: "100%" }}>Isolated from live data. No email is sent. Replies are read by a rule-based stand-in for the AI; every decision comes from the real rules.</span>
            </div>
          )}

          {mode === "sandbox" && closed && page !== "final" && (
            <p className="callout ok no-print" style={{ marginBottom: 14 }}>The RSVP window has closed. <button type="button" className="link" onClick={() => go("final")}>Open the final headcount</button></p>
          )}
          {liveError && mode !== "sandbox" && <p className="callout warn" role="alert" style={{ marginBottom: 14 }}>{liveError}</p>}
          {tick && mode === "live" && <p className="muted small" style={{ marginBottom: 10 }}>{tick.ran ? `Last check: ${tick.replies_processed ?? 0} ${tick.replies_processed === 1 ? "reply" : "replies"} read, ${tick.clarifications_sent ?? 0} clarifying emails sent.` : tick.skipped}</p>}

          {!(page === "command" && !view) && page !== "how" && (
            <div className="page-h">
              <div>
                <h1 key={page}><Words text={title.t} /></h1>
                <p><FadeText>{title.d}</FadeText></p>
              </div>
              {page === "guests" && view && <Badge tone="grey">{plural(view.guests.length, "guest")}</Badge>}
            </div>
          )}

          <div key={`${page}-${view ? "v" : "n"}`} className="page-in">
            {body()}
          </div>

          <div hidden={!showCreate} style={{ marginTop: page === "create" ? 0 : 28 }}>
            {page === "command" && !view && <h2 style={{ font: "800 20px var(--head)", margin: "0 0 12px" }}>Create an event</h2>}
            <CreateEvent
              existingEventId={control?.event?.event_id ?? null}
              onLaunched={() => void openLive().then(() => undefined)}
              onSandbox={(c) => startSandbox(c)}
              onSample={() => startSandbox(SAMPLE_CONFIG)}
            />
          </div>
        </main>
      </div>

      {drawer && view && <GuestDrawer view={view} id={drawer} onClose={() => setDrawer(null)} />}
    </div>
  );
}
