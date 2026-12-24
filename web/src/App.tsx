import { useCallback, useEffect, useMemo, useState } from "react";
import type { AreaData, AreaMeta } from "./data";
import { areaLabel, downloadReport, droneStates, fetchArea, fetchAreas, indexPlan, teamStates } from "./data";
import { fetchFire, type FireData, type FireMeta } from "./fire";
import FireWork from "./FireView";
import FieldView, { unitCells, type Unit } from "./FieldView";
import { t as tr, type Key, type Lang } from "./i18n";
import MapView, { type CellLayer } from "./MapView";
import { CellDetail, Fleet, Legend, PriorityList, SimChart } from "./panels";
import Timeline from "./Timeline";

type View = "coord" | "field";
type PlanKey = "optimized" | "baseline";
type Load<T> = { state: "loading" } | { state: "error"; msg: string } | { state: "ok"; value: T };

// durum URL'de tutulur (paylaşılabilir, yenilemede korunur)
function readUrl() {
  const q = new URLSearchParams(location.search);
  return {
    area: q.get("area"), view: (q.get("view") as View) || "coord", lang: (q.get("lang") as Lang) || "tr",
    t: Number(q.get("t") ?? 0) || 0, layer: (q.get("layer") as CellLayer) || "priority",
    plan: (q.get("plan") as PlanKey) || "optimized", cell: q.get("cell"),
  };
}

export default function App() {
  const init = useMemo(readUrl, []);
  const [lang, setLang] = useState<Lang>(init.lang === "en" ? "en" : "tr");
  const [areas, setAreas] = useState<Load<AreaMeta[]>>({ state: "loading" });
  const [areaName, setAreaName] = useState<string | null>(init.area);
  const [data, setData] = useState<Load<AreaData>>({ state: "loading" });
  const [fire, setFire] = useState<Load<FireData>>({ state: "loading" });
  const [time, setTime] = useState(init.t);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<View>(init.view);
  const [layer, setLayer] = useState<CellLayer>(init.layer);
  const [plan, setPlan] = useState<PlanKey>(init.plan);
  const [showBuildings, setShowBuildings] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [unit, setUnit] = useState<Unit>({ kind: "t", id: 0 });
  const [reload, setReload] = useState(0);
  const [report, setReport] = useState<"idle" | "busy" | "error">("idle");

  useEffect(() => { document.documentElement.lang = lang; }, [lang]);

  useEffect(() => {
    setAreas({ state: "loading" });
    fetchAreas().then((a) => { setAreas({ state: "ok", value: a }); setAreaName((n) => n && a.some((x) => x.name === n) ? n : a[0]?.name ?? null); })
      .catch((e: Error) => setAreas({ state: "error", msg: e.message }));
  }, [reload]);

  const meta = areas.state === "ok" ? areas.value.find((a) => a.name === areaName) : undefined;
  const isFire = meta?.hazard === "wildfire";
  useEffect(() => {
    if (!meta || meta.hazard !== "wildfire") return;
    setFire({ state: "loading" });
    fetchFire(meta as unknown as FireMeta).then((f) => setFire({ state: "ok", value: f }))
      .catch((e: Error) => setFire({ state: "error", msg: e.message }));
  }, [meta, reload]);

  useEffect(() => {
    if (!meta || meta.hazard === "wildfire") return;
    setData({ state: "loading" }); setSelected(null);
    fetchArea(meta).then((d) => {
      setData({ state: "ok", value: d });
      if (init.cell) { const i = d.cells.findIndex((c) => c.id === init.cell); if (i >= 0) setSelected(i); }
    }).catch((e: Error) => setData({ state: "error", msg: e.message }));
  }, [meta, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  // URL eşitleme (oynatma sırasında yazma)
  useEffect(() => {
    if (playing) return;
    const q = new URLSearchParams();
    if (areaName) q.set("area", areaName);
    q.set("view", view); q.set("lang", lang); q.set("t", time.toFixed(1)); q.set("layer", layer); q.set("plan", plan);
    if (selected != null && data.state === "ok") q.set("cell", data.value.cells[selected].id);
    history.replaceState(null, "", `?${q}`);
  }, [areaName, view, lang, time, layer, plan, selected, playing, data]);

  const d = data.state === "ok" ? data.value : null;
  const ix = useMemo(() => (d ? indexPlan(d.timeline[plan], d.cells, d.timeline.launches) : null), [d, plan]);
  const post = !!d && time >= d.meta.damage_layer_h;
  const drones = useMemo(() => (d && ix ? droneStates(ix, d.meta, d.timeline.launches, time) : []), [d, ix, time]);
  const teams = useMemo(() => (d && ix ? teamStates(ix, d.meta, d.timeline.launches, d.cells, time) : []), [d, ix, time]);
  const focusCells = useMemo(() => (view === "field" && ix ? unitCells(ix, unit) : undefined), [view, ix, unit]);
  const onUnit = useCallback((kind: "d" | "t", id: number) => { setUnit({ kind, id }); setView("field"); }, []);

  useEffect(() => { setReport("idle"); }, [areaName, lang, time]);   // eski hata iletisi kalmasın
  const reportMeta = isFire ? (fire.state === "ok" ? fire.value.meta : null) : view === "coord" && d ? d.meta : null;
  const onReport = async () => {
    if (!reportMeta) return;
    setReport("busy");
    try { await downloadReport(reportMeta.name, lang, Math.min(time, reportMeta.horizon_h)); setReport("idle"); }
    catch { setReport("error"); }
  };

  const layers: [CellLayer, Key][] = [["priority", "lPriority"], ["uncertainty", "lUncertainty"], ["drone", "lDroneValue"], ["shaking", "lShaking"]];

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="brand__mark">{tr(lang, "title")}</span><span className="brand__sub muted">{tr(lang, isFire ? "subtitleFire" : "subtitle")}</span></div>
        <nav className="seg" aria-label={tr(lang, "area")}>
          {areas.state === "ok" && areas.value.map((a) => (
            <button key={a.name} type="button" className="seg__btn" aria-pressed={a.name === areaName} onClick={() => setAreaName(a.name)}>
              {areaLabel(a, lang)}{a.hazard === "wildfire" ? <span className="seg__note"> {tr(lang, a.role === "scenario" ? "wildfireScenario" : "wildfire")}</span>
                : a.role !== "headline" && <span className="seg__note"> {tr(lang, a.role as Key)}</span>}
            </button>
          ))}
        </nav>
        <div className="topbar__end">
          {reportMeta && <div className="report">
            {report === "error" && <span className="report__error small" role="alert">{tr(lang, "reportError")}</span>}
            <button type="button" className="btn" disabled={report === "busy"} aria-busy={report === "busy"} title={tr(lang, "reportHint")} onClick={onReport}>
              {tr(lang, report === "busy" ? "reportBusy" : "report")}
            </button>
          </div>}
          {!isFire && <div className="seg" role="group" aria-label="view">
            <button type="button" className="seg__btn" aria-pressed={view === "coord"} onClick={() => setView("coord")}>{tr(lang, "coordinator")}</button>
            <button type="button" className="seg__btn" aria-pressed={view === "field"} onClick={() => setView("field")}>{tr(lang, "field")}</button>
          </div>}
          <div className="seg" role="group" aria-label={tr(lang, "lang")}>
            {(["tr", "en"] as const).map((l) => <button key={l} type="button" className="seg__btn" aria-pressed={lang === l} onClick={() => setLang(l)}>{l.toUpperCase()}</button>)}
          </div>
        </div>
      </header>

      {isFire ? (
        fire.state === "ok" ? <FireWork data={fire.value} lang={lang} time={Math.min(time, fire.value.meta.horizon_h)} setTime={setTime} />
          : fire.state === "error" ? <main className="state"><p>{tr(lang, "error")}: <span className="measured">{fire.msg}</span></p>
            <button className="btn btn--primary" type="button" onClick={() => setReload((r) => r + 1)}>{tr(lang, "retry")}</button></main>
          : <main className="state" aria-busy="true"><div className="skeleton skeleton--map" /><div className="skeleton skeleton--side" /><p className="muted">{tr(lang, "loading")}</p></main>
      ) : areas.state === "loading" || (meta && data.state === "loading") ? (
        <main className="state" aria-busy="true"><div className="skeleton skeleton--map" /><div className="skeleton skeleton--side" /><p className="muted">{tr(lang, "loading")}</p></main>
      ) : areas.state === "error" || data.state === "error" ? (
        <main className="state"><p>{tr(lang, "error")}: <span className="measured">{areas.state === "error" ? areas.msg : data.state === "error" ? data.msg : ""}</span></p>
          <button className="btn btn--primary" type="button" onClick={() => setReload((r) => r + 1)}>{tr(lang, "retry")}</button></main>
      ) : !d || !ix ? (
        <main className="state"><p>{tr(lang, "empty")}</p></main>
      ) : (
        <main className={`work work--${view}`}>
          <div className="mapwrap">
            <MapView data={d} ix={ix} time={time} post={post} lang={lang} layer={layer} showBuildings={showBuildings} showRoutes={showRoutes}
              drones={drones} teams={teams} selected={selected} onSelect={setSelected} focusCells={focusCells}
              focusDrone={view === "field" && unit.kind === "d" ? unit.id : null} focusTeam={view === "field" && unit.kind === "t" ? unit.id : null} />
            <div className="mapctl">
              <div className="seg seg--stack" role="radiogroup" aria-label={tr(lang, "layer")}>
                {layers.map(([k, label]) => <button key={k} type="button" role="radio" className="seg__btn" aria-checked={layer === k} aria-pressed={layer === k} onClick={() => setLayer(k)}>{tr(lang, label)}</button>)}
              </div>
              <label className="check"><input type="checkbox" checked={showBuildings} onChange={(e) => setShowBuildings(e.target.checked)} />{tr(lang, "buildings")}</label>
              <label className="check"><input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} />{tr(lang, "routes")}</label>
              <div className="seg" role="group" aria-label={tr(lang, "plan")}>
                {(["optimized", "baseline"] as const).map((k) => <button key={k} type="button" className="seg__btn" aria-pressed={plan === k} onClick={() => setPlan(k)}>{tr(lang, k)}</button>)}
              </div>
              <Legend layer={layer} post={post} showBuildings={showBuildings} lang={lang} scenario={d.meta.role === "scenario"} />
            </div>
          </div>
          <aside className="side">
            {d.meta.role === "scenario" && (
              <section className="panel scenario" aria-labelledby="sn-h">
                <h2 id="sn-h" className="panel__title">{tr(lang, "scenarioTitle")}</h2>
                <p className="small">{tr(lang, "scenarioNote")}</p>
              </section>
            )}
            {view === "coord" ? (
              <>
                {selected != null && <CellDetail c={d.cells[selected]} ix={ix} time={time} post={post} lang={lang} onClose={() => setSelected(null)} />}
                <PriorityList data={d} ix={ix} time={time} post={post} lang={lang} selected={selected} onSelect={setSelected} />
                <Fleet drones={drones} teams={teams} lang={lang} onUnit={onUnit} />
                <SimChart sim={d.sim} lang={lang} />
              </>
            ) : (
              <FieldView data={d} ix={ix} time={time} lang={lang} drones={drones} teams={teams} unit={unit} setUnit={setUnit} />
            )}
            <p className="muted small attribution">{tr(lang, "attribution")}</p>
          </aside>
          <Timeline meta={d.meta} time={time} setTime={setTime} playing={playing} setPlaying={setPlaying} lang={lang}
            phase={d.meta.role === "scenario" ? tr(lang, "phaseScenario") : undefined} />
        </main>
      )}
    </div>
  );
}
