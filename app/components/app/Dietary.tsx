"use client";

import { useMemo, useState } from "react";
import { DIET_META, GROUP_LABEL, dietPeople, summariseDiet, type DietGroup, type DietPerson } from "@/lib/dietaryReport";
import type { EventView } from "@/lib/view";
import { Badge, plural } from "./ui";

/** Dietary needs per person. Provisional before close; attending guests only after. Missing information is never shown as "no requirement". */
export default function Dietary({ view, openGuest }: { view: EventView; openGuest: (id: string) => void }) {
  const closed = view.event.closed;
  const [term, setTerm] = useState<string | null>(null);
  const [none, setNone] = useState(false);

  const people: DietPerson[] = useMemo(() => {
    const base = view.guests.filter((g) => (closed ? g.status === "ATTENDING" : g.status === "ACCEPTED")).map((g) => ({ guest_id: g.guest_id, name: g.name, seatsOrParty: closed ? g.seats : 1 + g.plus_ones, dietary: g.dietary }));
    const list = dietPeople(base);
    const seat = new Map<string, string>();
    for (const p of view.plan?.placements ?? []) seat.set(`${p.guest_id}:${p.member_index}`, p.table_id);
    return list.map((p) => ({ ...p, table_id: seat.get(`${p.guest_id}:${p.member_index}`) ?? null }));
  }, [view.guests, view.plan, closed]);

  const sum = summariseDiet(people);
  const groups = (["allergy", "religious", "preference", "other"] as DietGroup[]).map((g) => ({ g, items: sum.byTerm.filter((t) => t.group === g) })).filter((x) => x.items.length > 0);
  const shown = none ? people.filter((p) => !p.stated) : term ? people.filter((p) => p.requirements.includes(term)) : [];

  const byTable = useMemo(() => {
    const m = new Map<string, Map<string, number>>();
    for (const p of people) {
      if (!p.table_id) continue;
      const t = m.get(p.table_id) ?? new Map<string, number>();
      for (const r of new Set(p.requirements)) t.set(r, (t.get(r) ?? 0) + 1);
      m.set(p.table_id, t);
    }
    return m;
  }, [people]);

  return (
    <div className="stack">
      <p className={`callout ${closed ? "ok" : "warn"}`}>
        {closed ? "Final: counts cover the people who hold a confirmed seat, including the guests they bring. Waitlisted guests are not counted." : "Provisional: counts cover everyone who has said yes so far and will change until the window closes."}
      </p>

      <section className="metrics" style={{ gridTemplateColumns: "repeat(4, minmax(0,1fr))" }} aria-label="Dietary overview">
        <div className="metric"><span className="metric-l">People counted</span><span className="metric-n">{sum.people}</span><span className="metric-c">Per person, not per invitation</span></div>
        <div className="metric"><span className="metric-l">With a stated requirement</span><span className="metric-n">{sum.withRequirements}</span><span className="metric-c">{sum.people ? Math.round((sum.withRequirements / sum.people) * 100) : 0}% of people</span></div>
        <button type="button" className="metric" onClick={() => { setNone(true); setTerm(null); }}><span className="metric-l">None stated</span><span className="metric-n">{sum.noneStated}</span><span className="metric-c">Reply did not mention one. Select to list</span></button>
        <div className={`metric${sum.allergies ? " is-risk" : ""}`}><span className="metric-l">Allergies and intolerances</span><span className="metric-n">{sum.allergies}</span><span className="metric-c">Highest care</span></div>
      </section>

      {sum.people === 0 ? (
        <div className="card"><div className="empty"><h2>Nothing to count yet</h2><p>Dietary needs appear here as guests reply.</p></div></div>
      ) : (
        <div className="grid-2e">
          {groups.map(({ g, items }) => (
            <section key={g} className="card" aria-label={GROUP_LABEL[g]}>
              <div className="card-h"><h2>{GROUP_LABEL[g]}</h2>{g === "allergy" && <Badge tone="bad">Needs care</Badge>}</div>
              <ul className="list">
                {items.map((t) => (
                  <li key={t.term}>
                    <button type="button" className={`attn${term === t.term ? " attn-info" : ""}`} style={{ alignItems: "center", justifyContent: "space-between" }} onClick={() => { setTerm(term === t.term ? null : t.term); setNone(false); }} aria-pressed={term === t.term}>
                      <b>{t.label}</b>
                      <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
                        <span className="bar" style={{ width: 90 }}><span style={{ width: `${(t.count / Math.max(1, sum.people)) * 100}%`, background: g === "allergy" ? "#b3261e" : undefined }} /></span>
                        <b>{t.count}</b>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {sum.overlaps && <p className="muted small">Some people have more than one requirement, so the category counts add up to more than the number of people with a requirement ({sum.withRequirements}).</p>}

      {(term || none) && (
        <section className="card" aria-live="polite">
          <div className="card-h"><h2>{none ? "People with no dietary information" : `${DIET_META[term!]?.label ?? term}: ${plural(shown.length, "person", "people")}`}</h2><button type="button" className="link" onClick={() => { setTerm(null); setNone(false); }}>Clear</button></div>
          <ul className="list">
            {shown.map((p) => (
              <li key={`${p.guest_id}-${p.member_index}`} style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                <button type="button" className="link" onClick={() => openGuest(p.guest_id)}>{p.name}{p.member_index ? ` · guest ${p.member_index}` : ""}</button>
                <span className="muted small">{p.table_id ? `Table ${p.table_id}` : p.guest_id}</span>
              </li>
            ))}
          </ul>
          {none && <p className="muted small" style={{ marginTop: 8 }}>“None stated” means the reply did not mention a requirement for this person. It is not the same as confirmed “no requirement”.</p>}
        </section>
      )}

      {byTable.size > 0 && (
        <section className="card" aria-labelledby="tbl-diet">
          <div className="card-h"><h2 id="tbl-diet">By table</h2><p>{closed ? "From the final seating" : "Provisional"}</p></div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Table</th><th>Dietary requirements</th></tr></thead>
              <tbody>
                {[...byTable.entries()].map(([id, m]) => (
                  <tr key={id} style={{ cursor: "default" }}><td><b>{view.venue.tables.find((t) => t.table_id === id)?.table_label ?? id}</b> <span className="muted">{id}</span></td><td>{[...m.entries()].map(([d, n]) => <Badge key={d} tone={DIET_META[d]?.group === "allergy" ? "bad" : "iris"}>{DIET_META[d]?.label ?? d} · {n}</Badge>)} </td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <p className="muted small">Dietary information stays inside this workspace and the host report. The caterer is never contacted.</p>
    </div>
  );
}
