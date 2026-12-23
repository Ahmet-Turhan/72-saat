import { useMemo } from "react";
import type { AreaData, Cell, DroneState, PlanIndex, Simulation, TeamState } from "./data";
import { valueAt } from "./data";
import { fmt, t as tr, type Key, type Lang } from "./i18n";
import type { CellLayer } from "./MapView";

// ---------- öncelik listesi ----------
interface ListProps { data: AreaData; ix: PlanIndex; time: number; post: boolean; lang: Lang; selected: number | null; onSelect: (i: number) => void }

export function PriorityList({ data, ix, time, post, lang, selected, onSelect }: ListProps) {
  const top = useMemo(() => [...data.cells].sort((a, b) => valueAt(b, post) - valueAt(a, post)).slice(0, 12), [data.cells, post]);
  return (
    <section className="panel" aria-labelledby="pl-h">
      <h2 id="pl-h" className="panel__title">{tr(lang, "priorityList")}</h2>
      <table className="table">
        <thead><tr><th scope="col">#</th><th scope="col">{tr(lang, "cell")}</th><th scope="col" className="num">{tr(lang, "score")}</th><th scope="col">{tr(lang, "why")}</th><th scope="col">{tr(lang, "status")}</th></tr></thead>
        <tbody>
          {top.map((c, i) => (
            <tr key={c.id} aria-selected={selected === c.idx} className={selected === c.idx ? "is-selected" : ""}>
              <td className="measured">{i + 1}</td>
              <td><button className="linkbtn measured" type="button" onClick={() => onSelect(c.idx)}>{c.id}</button></td>
              <td className="num measured">{fmt(lang, valueAt(c, post), 2)}</td>
              <td><Drivers c={c} post={post} lang={lang} /></td>
              <td><Status c={c} ix={ix} time={time} lang={lang} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Drivers({ c, post, lang }: { c: Cell; post: boolean; lang: Lang }) {
  const parts: [Key, number][] = post
    ? [["dDamage", c.c_damage], ["dPopulation", c.c_population], ["dAccess", c.c_access]]
    : [["dShaking", c.cpre_shaking], ["dPopulation", c.cpre_population], ["dBuildings", c.cpre_buildings]];
  return (
    <span className="drivers" title={parts.map(([k, v]) => `${tr(lang, k)} ${fmt(lang, v, 2)}`).join(", ")}>
      {parts.map(([k, v]) => (
        <span key={k} className="driver"><span className="driver__track"><span className="driver__bar" style={{ inlineSize: `${Math.round(100 * v)}%` }} /></span>
          <span className="driver__label">{tr(lang, k)} <span className="measured">{fmt(lang, v, 2)}</span></span></span>
      ))}
    </span>
  );
}

function Status({ c, ix, time, lang }: { c: Cell; ix: PlanIndex; time: number; lang: Lang }) {
  const team = ix.teamAt[c.idx], drone = ix.observedAt[c.idx];
  if (team <= time) return <span className="chip chip--person" title={tr(lang, "teamThere")}>{tr(lang, "teamShort")} <span className="measured">{fmt(lang, team, 1)}</span></span>;
  if (drone <= time) return <span className="chip chip--cool" title={tr(lang, "sawDrone")}>{tr(lang, "droneShort")} <span className="measured">{fmt(lang, drone, 1)}</span></span>;
  return <span className="chip">{tr(lang, "pending")}</span>;
}

// ---------- hücre ayrıntısı ----------
export function CellDetail({ c, ix, time, post, lang, onClose }: { c: Cell; ix: PlanIndex; time: number; post: boolean; lang: Lang; onClose: () => void }) {
  const comp: [Key, number][] = post
    ? [["dDamage", c.c_damage], ["dPopulation", c.c_population], ["dAccess", c.c_access]]
    : [["dShaking", c.cpre_shaking], ["dPopulation", c.cpre_population], ["dBuildings", c.cpre_buildings], ["dAccess", c.cpre_access]];
  const unc: [Key, number][] = [["uModel", c.u_model], ["uNoImage", c.u_no_image], ["uAlign", c.u_alignment]];
  return (
    <section className="panel detail" aria-labelledby="cd-h">
      <div className="panel__head">
        <h2 id="cd-h" className="panel__title">{tr(lang, "cell")} <span className="measured">{c.id}</span></h2>
        <button className="btn" type="button" onClick={onClose}>{tr(lang, "close")}</button>
      </div>
      <div className="detail__reading">
        <span className="reading">{fmt(lang, valueAt(c, post), 2)}</span>
        <span className="muted">{tr(lang, "rankNow")} <span className="measured">{post ? c.rank : c.rank_pre}</span></span>
      </div>
      <h3 className="detail__h">{tr(lang, "components")}</h3>
      <Bars items={comp} lang={lang} />
      <h3 className="detail__h">{tr(lang, "uParts")} <span className="measured">{fmt(lang, c.uncertainty, 2)}</span></h3>
      <Bars items={unc} lang={lang} />
      <dl className="facts">
        <dt>{tr(lang, "expDamaged")}</dt><dd className="measured">{fmt(lang, c.exp_damaged, 1)}</dd>
        <dt>{tr(lang, "buildingsN")}</dt><dd className="measured">{c.n_buildings}</dd>
        <dt>{tr(lang, "population")}</dt><dd className="measured">{fmt(lang, c.population, 0)}</dd>
        <dt>{tr(lang, "roadDist")}</dt><dd className="measured">{fmt(lang, c.road_m, 0)} m</dd>
        <dt>{tr(lang, "mmi")}</dt><dd className="measured">MMI {fmt(lang, c.mmi_max, 1)}</dd>
        <dt>{tr(lang, "sawDrone")}</dt><dd className="measured">{Number.isFinite(ix.observedAt[c.idx]) ? `T+${fmt(lang, ix.observedAt[c.idx], 1)}` : "–"}</dd>
        <dt>{tr(lang, "teamThere")}</dt><dd className="measured">{Number.isFinite(ix.teamAt[c.idx]) ? `T+${fmt(lang, ix.teamAt[c.idx], 1)}` : "–"}</dd>
      </dl>
      <span className="visually-hidden">{time}</span>
    </section>
  );
}

function Bars({ items, lang }: { items: [Key, number][]; lang: Lang }) {
  return (
    <ul className="bars">
      {items.map(([k, v]) => (
        <li key={k}><span className="bars__label">{tr(lang, k)}</span>
          <span className="bars__track"><span className="bars__fill" style={{ inlineSize: `${Math.round(100 * (v ?? 0))}%` }} /></span>
          <span className="measured num">{fmt(lang, v, 2)}</span></li>
      ))}
    </ul>
  );
}

// ---------- kaynak durumu ----------
const DS: Record<DroneState["status"], Key> = { waiting: "sWaiting", flying: "sFlying", ground: "sGround", repair: "sRepair", done: "sDone" };
const TS: Record<TeamState["status"], Key> = { waiting: "sWaiting", moving: "sMoving", working: "sWorking", idle: "sIdle" };

export function Fleet({ drones, teams, lang, onUnit }: { drones: DroneState[]; teams: TeamState[]; lang: Lang; onUnit?: (kind: "d" | "t", id: number) => void }) {
  return (
    <section className="panel" aria-labelledby="fl-h">
      <h2 id="fl-h" className="panel__title">{tr(lang, "fleet")}</h2>
      <div className="fleet">
        <div>
          <h3 className="detail__h">{tr(lang, "drones")}</h3>
          <ul className="units">
            {drones.map((d) => (
              <li key={d.id}>
                <button className="unit unit--cool" type="button" onClick={() => onUnit?.("d", d.id)}>
                  <span className="unit__id">{lang === "tr" ? "İ" : "D"}{d.id + 1}</span>
                  <span className="unit__status">{tr(lang, DS[d.status])}</span>
                  {d.battery != null && <Battery v={d.battery} />}
                  <span className="measured muted">{d.cellsDone} {tr(lang, "cellsDone")}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="detail__h">{tr(lang, "teams")}</h3>
          <ul className="units">
            {teams.map((s) => (
              <li key={s.id}>
                <button className="unit unit--person" type="button" onClick={() => onUnit?.("t", s.id)}>
                  <span className="unit__id">{lang === "tr" ? "E" : "T"}{s.id + 1}</span>
                  <span className="unit__status">{tr(lang, TS[s.status])}</span>
                  <span className="measured muted">{s.cellsDone} {tr(lang, "cellsDone")}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function Battery({ v }: { v: number }) {
  const pct = Math.max(0, Math.min(1, v));
  return (
    <span className="battery" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100 * pct)}>
      <span className="battery__fill" style={{ inlineSize: `${Math.round(100 * pct)}%` }} data-low={pct < 0.3 || undefined} />
      <span className="measured">{Math.round(100 * pct)}%</span>
    </span>
  );
}

// ---------- simülasyon karşılaştırması (şerit grafik) ----------
export function SimChart({ sim, lang }: { sim: Simulation; lang: Lang }) {
  const o = sim.optimized.verify_wmean_h, b = sim.baseline.verify_wmean_h;
  const all = [...o, ...b];
  const lo = Math.floor(Math.min(...all)), hi = Math.ceil(Math.max(...all));
  const W = 320, rowH = 46, pad = 8, x = (v: number) => pad + ((v - lo) / Math.max(hi - lo, 1e-6)) * (W - 2 * pad);
  const med = (a: number[]) => { const s = [...a].sort((p, q) => p - q); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; };
  const better = o.filter((v, i) => v < b[i]).length / o.length;
  const rows: [Key, number[], string][] = [["optimized", o, "dot--ink"], ["baseline", b, "dot--muted"]];
  const ticks = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((v, _, a) => a.length <= 8 || v % 2 === 0);
  return (
    <section className="panel" aria-labelledby="sc-h">
      <h2 id="sc-h" className="panel__title">{tr(lang, "comparison")}</h2>
      <p className="muted small">{tr(lang, "compNote")}</p>
      <svg viewBox={`0 0 ${W} ${rows.length * rowH + 38}`} className="strip" role="img" aria-label={tr(lang, "comparison")}>
        {rows.map(([k, vals, cls], r) => (
          <g key={k} transform={`translate(0 ${r * rowH + 30})`}>
            <text x={pad} y={-14} className="strip__label">{tr(lang, k)} <tspan className="strip__val">{fmt(lang, med(vals), 1)} {tr(lang, "hours")}</tspan></text>
            <line x1={pad} x2={W - pad} y1={0} y2={0} className="strip__axis" />
            {vals.map((v, i) => <circle key={i} cx={x(v)} cy={0} r={4} className={`dot ${cls}`}><title>{`${tr(lang, k)}: ${fmt(lang, v, 2)} ${tr(lang, "hours")}`}</title></circle>)}
            <line x1={x(med(vals))} x2={x(med(vals))} y1={-9} y2={9} className="strip__median" />
          </g>
        ))}
        {ticks.map((v) => <text key={v} x={x(v)} y={rows.length * rowH + 32} className="strip__tick">{v}</text>)}
      </svg>
      <table className="table table--compact">
        <thead><tr><th scope="col">{tr(lang, "plan")}</th><th scope="col" className="num">{tr(lang, "median")}</th></tr></thead>
        <tbody>
          <tr><td>{tr(lang, "optimized")}</td><td className="num measured">{fmt(lang, med(o), 1)} {tr(lang, "hours")}</td></tr>
          <tr><td>{tr(lang, "baseline")}</td><td className="num measured">{fmt(lang, med(b), 1)} {tr(lang, "hours")}</td></tr>
        </tbody>
      </table>
      <p className="small">{tr(lang, "better")}: <span className="measured">{Math.round(100 * better)}%</span> {tr(lang, "ofRuns")}</p>
    </section>
  );
}

// ---------- açıklama (legend) ----------
export function Legend({ layer, post, showBuildings, lang, scenario = false }: { layer: CellLayer; post: boolean; showBuildings: boolean; lang: Lang; scenario?: boolean }) {
  const name: Record<CellLayer, Key> = { priority: "lPriority", uncertainty: "lUncertainty", shaking: "lShaking", drone: "lDroneValue" };
  const dmg: [Key, string][] = [["noDamage", "dmg-0"], ["minor", "dmg-1"], ["major", "dmg-2"], ["destroyed", "dmg-3"], ["noImage", "no-image"]];
  return (
    <div className="legend" aria-label="legend">
      <div className="legend__row"><span>{tr(lang, name[layer])}</span><span className="muted small">{tr(lang, "low")}</span><span className="legend__ramp" /><span className="muted small">{tr(lang, "high")}</span></div>
      {showBuildings && (post
        ? <div className="legend__row legend__row--wrap"><span>{tr(lang, "legendDamage")}</span>{dmg.map(([k, cls]) => <span key={k} className="legend__item"><span className={`swatch swatch--${cls}`} />{tr(lang, k)}</span>)}</div>
        : <p className="muted small">{tr(lang, scenario ? "scenarioDamageNote" : "preDamageNote")}</p>)}
    </div>
  );
}
