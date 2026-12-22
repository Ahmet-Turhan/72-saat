import type { AreaData, DroneState, PlanIndex, TeamState } from "./data";
import { fmt, t as tr, type Key, type Lang } from "./i18n";
import { Battery } from "./panels";

export type Unit = { kind: "d" | "t"; id: number };

interface Props { data: AreaData; ix: PlanIndex; time: number; lang: Lang; drones: DroneState[]; teams: TeamState[]; unit: Unit; setUnit: (u: Unit) => void }

/** Birimin atanmış hücreleri (haritada vurgulanır). */
export function unitCells(ix: PlanIndex, unit: Unit): Set<number> {
  const s = new Set<number>();
  if (unit.kind === "d") (ix.byDrone.get(unit.id) ?? []).forEach((f) => f.visits.forEach((v) => s.add(v[0])));
  else (ix.byTeam.get(unit.id) ?? []).forEach((x) => s.add(x.cell));
  return s;
}

// Saha görünümü: ekip lideri / İHA operatörü (tablet, dokunmatik)
export default function FieldView({ data, ix, time, lang, drones, teams, unit, setUnit }: Props) {
  const pfx = (k: "d" | "t") => (k === "d" ? (lang === "tr" ? "İ" : "D") : (lang === "tr" ? "E" : "T"));
  const cellId = (i: number) => data.cells[i].id;
  let current: { label: string; when: string } | null = null;
  let upcoming: { cell: string; task: Key; at: number }[] = [];
  let state: string;
  let battery: number | null = null;
  if (unit.kind === "d") {
    const d = drones[unit.id];
    state = tr(lang, ({ waiting: "sWaiting", flying: "sFlying", ground: "sGround", repair: "sRepair", done: "sDone" } as const)[d.status]);
    battery = d.battery;
    const visits = (ix.byDrone.get(unit.id) ?? []).flatMap((f) => f.visits);
    const now = visits.find((v) => v[2] <= time && time <= v[3]);
    if (now) current = { label: `${cellId(now[0])}`, when: `T+${fmt(lang, now[2], 1)}` };
    upcoming = visits.filter((v) => v[2] > time).slice(0, 8).map((v) => ({ cell: cellId(v[0]), task: v[1] === "verify" ? "verify" : "scan", at: v[2] }));
  } else {
    const s = teams[unit.id];
    state = tr(lang, ({ waiting: "sWaiting", moving: "sMoving", working: "sWorking", idle: "sIdle" } as const)[s.status]);
    if (s.trip) current = { label: cellId(s.trip.cell), when: `T+${fmt(lang, s.trip.arrive, 1)}` };
    upcoming = (ix.byTeam.get(unit.id) ?? []).filter((x) => x.depart > time).slice(0, 8).map((x) => ({ cell: cellId(x.cell), task: "search", at: x.arrive }));
  }
  return (
    <section className="panel field" aria-labelledby="fv-h">
      <h2 id="fv-h" className="panel__title">{tr(lang, "unit")}</h2>
      <div className="unitpick" role="radiogroup" aria-label={tr(lang, "unit")}>
        {drones.map((d) => (
          <button key={`d${d.id}`} type="button" role="radio" aria-checked={unit.kind === "d" && unit.id === d.id}
            className="pick pick--cool" onClick={() => setUnit({ kind: "d", id: d.id })}>{pfx("d")}{d.id + 1}</button>
        ))}
        {teams.map((s) => (
          <button key={`t${s.id}`} type="button" role="radio" aria-checked={unit.kind === "t" && unit.id === s.id}
            className="pick pick--person" onClick={() => setUnit({ kind: "t", id: s.id })}>{pfx("t")}{s.id + 1}</button>
        ))}
      </div>
      <div className="field__now">
        <span className="reading">{pfx(unit.kind)}{unit.id + 1}</span>
        <span className="field__state">{state}</span>
        {battery != null && <><span className="muted small">{tr(lang, "battery")}</span><Battery v={battery} /></>}
      </div>
      <dl className="facts">
        <dt>{tr(lang, "current")}</dt>
        <dd>{current ? <><span className="measured">{current.label}</span> <span className="muted measured">{current.when}</span></> : "–"}</dd>
      </dl>
      <h3 className="detail__h">{tr(lang, "upcoming")}</h3>
      {upcoming.length ? (
        <ol className="tasks">
          {upcoming.map((u, i) => (
            <li key={i}><span className="measured">{u.cell}</span><span>{tr(lang, u.task)}</span><span className="measured muted">T+{fmt(lang, u.at, 1)}</span></li>
          ))}
        </ol>
      ) : <p className="muted">{tr(lang, "noTask")}</p>}
    </section>
  );
}
