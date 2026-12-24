// Orman yangını görünümü: harita (öncelik/tehdit, yanan hücreler, sıcak noktalar, su noktaları, hava aracı görevleri),
// öncelik listesi, hava aracı tablosu ve doğrulama özeti. Zaman kaydırıcısı deprem tarafıyla aynı bileşen.
import { MapboxOverlay } from "@deck.gl/mapbox";
import { LineLayer, PathLayer, PolygonLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { Map as MlMap, NavigationControl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { palette, ramp, withAlpha } from "./colors";
import type { LngLat } from "./data";
import { afterEvent, burntBy, isDaylight, snapIndex, sortiesAt, type AirMethod, type FireCell, type FireData } from "./fire";
import { fmt, t as tr, type Key, type Lang } from "./i18n";
import Timeline from "./Timeline";

type FireLayer = "priority" | "threat";
const STYLE = "https://tiles.openfreemap.org/styles/dark";
const ACTIVE_H = 12;   // son 12 saatteki sıcak noktalar "aktif cephe"

interface Props { data: FireData; lang: Lang; time: number; setTime: (h: number) => void }

export default function FireWork({ data, lang, time, setTime }: Props) {
  const [playing, setPlaying] = useState(false);
  const [layer, setLayer] = useState<FireLayer>("priority");
  const [method, setMethod] = useState<AirMethod>("priority");
  const [selected, setSelected] = useState<number | null>(null);
  const s = snapIndex(data, time);
  const day = isDaylight(data, time);
  const sorties = useMemo(() => (day ? sortiesAt(data, method, time) : []), [data, method, time, day]);
  const marks = useMemo(() => [{ h: data.meta.horizon_h - data.step, label: tr(lang, "fireLastStep"), kind: "event" }], [data, lang]);
  const meta = { ...data.meta, drones_from_h: 0, teams_from_h: 0, damage_layer_h: Infinity };

  return (
    <main className="work work--coord">
      <div className="mapwrap">
        <FireMap data={data} time={time} snap={s} layer={layer} sorties={sorties} selected={selected} onSelect={setSelected} lang={lang} />
        <div className="mapctl">
          <div className="seg seg--stack" role="radiogroup" aria-label={tr(lang, "layer")}>
            {([["priority", "lPriority"], ["threat", "lThreat"]] as [FireLayer, Key][]).map(([k, label]) => (
              <button key={k} type="button" role="radio" className="seg__btn" aria-checked={layer === k} aria-pressed={layer === k} onClick={() => setLayer(k)}>{tr(lang, label)}</button>
            ))}
          </div>
          <div className="seg" role="group" aria-label={tr(lang, "plan")}>
            {(["priority", "threat_only"] as const).map((k) => (
              <button key={k} type="button" className="seg__btn" aria-pressed={method === k} onClick={() => setMethod(k)}>{tr(lang, k === "priority" ? "airPriority" : "airThreat")}</button>
            ))}
          </div>
          <FireLegend layer={layer} lang={lang} scenario={!!data.meta.scenario} perimeter={!data.meta.scenario && afterEvent(data, time)} />
        </div>
      </div>
      <aside className="side">
        {data.meta.scenario && <FireScenarioPanel data={data} lang={lang} />}
        <FireStatus data={data} time={time} snap={s} day={day} lang={lang} />
        {selected != null && <FireCellDetail data={data} c={data.cells[selected]} snap={s} time={time} lang={lang} onClose={() => setSelected(null)} />}
        <FirePriorityList data={data} snap={s} time={time} lang={lang} selected={selected} onSelect={setSelected} />
        <AircraftTable data={data} sorties={sorties} day={day} lang={lang} onSelect={setSelected} />
        {data.meta.validation && <FireValidationPanel data={data} lang={lang} />}
        <p className="muted small attribution">{tr(lang, data.meta.scenario ? "fireScenarioAttribution" : "fireAttribution")}</p>
      </aside>
      <Timeline meta={meta} time={time} setTime={setTime} playing={playing} setPlaying={setPlaying} lang={lang}
        marks={marks} phase={tr(lang, day ? "firePhaseDay" : "firePhaseNight")} phaseOn={day} />
    </main>
  );
}

// ---------- harita ----------
interface MapProps {
  data: FireData; time: number; snap: number; layer: FireLayer; lang: Lang;
  sorties: ReturnType<typeof sortiesAt>; selected: number | null; onSelect: (i: number | null) => void;
}

function FireMap({ data, time, snap, layer, sorties, selected, onSelect, lang }: MapProps) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const overlay = useRef<MapboxOverlay | null>(null);
  const pal = palette();

  useEffect(() => {
    if (!box.current) return;
    const m = new MlMap({ container: box.current, style: STYLE, bounds: data.meta.bbox, fitBoundsOptions: { padding: 32 }, attributionControl: { compact: true } });
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    const ov = new MapboxOverlay({ interleaved: false, layers: [] });
    m.addControl(ov);
    map.current = m; overlay.current = ov;
    return () => { m.remove(); map.current = null; overlay.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { map.current?.fitBounds(data.meta.bbox, { padding: 32, duration: 0 }); }, [data.meta.bbox]);

  const layers = useMemo(() => {
    const vals = layer === "priority" ? data.priority[snap] : data.threat[snap];
    // aynı hücredeki araç etiketleri üst üste binmesin: hücre içindeki sırasına göre kaydır
    const slot = new Map<string, number>();
    const seen = new Map<number, number>();
    for (const x of sorties) { const k = seen.get(x[3]) ?? 0; slot.set(x[1], k); seen.set(x[3], k + 1); }
    const hot = data.hotspots.map((p, i) => ({ p, h: data.hotspotH[i] })).filter((x) => x.h <= time);
    return [
      new PolygonLayer<FireCell>({
        id: "fire-cells", data: data.cells, getPolygon: (c) => c.ring, pickable: true, stroked: true, filled: true,
        getFillColor: (c) => (burntBy(c, time) ? withAlpha(pal.burnt, 170) : ramp(pal, vals[c.idx] / 1000)),
        getLineColor: (c) => (c.idx === selected ? pal.person : withAlpha(pal.rule, 90)),
        getLineWidth: (c) => (c.idx === selected ? 3 : 1), lineWidthUnits: "pixels",
        updateTriggers: { getFillColor: [snap, layer, time], getLineColor: [selected], getLineWidth: [selected] },
      }),
      new PathLayer<LngLat[]>({
        id: "effis", data: afterEvent(data, time) ? data.perimeter : [], getPath: (p) => [...p, p[0]], getColor: withAlpha(pal.ink, 150),
        getWidth: 1.5, widthUnits: "pixels",
      }),
      new ScatterplotLayer<{ p: LngLat; h: number }>({
        id: "hotspots", data: hot, getPosition: (x) => x.p, radiusUnits: "pixels",
        getRadius: (x) => (time - x.h <= ACTIVE_H ? 3.5 : 2),
        getFillColor: (x) => (time - x.h <= ACTIVE_H ? pal.fire : withAlpha(pal.fire, 70)),
        updateTriggers: { getRadius: [time], getFillColor: [time] },
      }),
      new ScatterplotLayer<LngLat>({
        id: "water", data: data.water, getPosition: (p) => p, getRadius: 2.5, radiusUnits: "pixels",
        getFillColor: withAlpha(pal.instrument, 80), stroked: false,
      }),
      new LineLayer<(typeof sorties)[number]>({
        id: "sortie-legs", data: sorties, getSourcePosition: (x) => data.water[x[5]], getTargetPosition: (x) => data.cells[x[3]].c,
        getColor: withAlpha(pal.instrument, 190), getWidth: 2, widthUnits: "pixels",
      }),
      new ScatterplotLayer<(typeof sorties)[number]>({
        id: "aircraft", data: sorties, getPosition: (x) => data.cells[x[3]].c, radiusUnits: "pixels", getRadius: 7,
        getFillColor: pal.instrument, stroked: true, getLineColor: pal.paper, lineWidthMinPixels: 2,
      }),
      new TextLayer<(typeof sorties)[number]>({
        id: "aircraft-labels", data: sorties, getPosition: (x) => data.cells[x[3]].c, characterSet: "auto",
        getText: (x) => airLabel(x[1], lang), getSize: 12, getColor: pal.ink,
        // komşu hedeflerde de okunabilsin: her araç kendi yönünde (6 yön), aynı hücrede ikinci halka
        getPixelOffset: (x) => {
          const n = Number(x[1].split("-")[1]) - 1, r = 20 + 14 * (slot.get(x[1]) ?? 0);
          const a = (n * Math.PI) / 3 - Math.PI / 2;
          return [Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)];
        },
        fontFamily: "Host Grotesk, sans-serif", fontWeight: 500, outlineWidth: 3, outlineColor: pal.paper, fontSettings: { sdf: true },
      }),
    ];
  }, [data, time, snap, layer, sorties, selected, pal, lang]);

  useEffect(() => {
    overlay.current?.setProps({
      layers,
      onClick: (info) => { if (info.layer?.id === "fire-cells") onSelect(info.object ? (info.object as FireCell).idx : null); },
      getTooltip: (info) => {
        if (info.layer?.id !== "fire-cells" || !info.object) return null;
        const c = info.object as FireCell;
        const v = (layer === "priority" ? data.priority[snap] : data.threat[snap])[c.idx] / 1000;
        const state = burntBy(c, time) ? tr(lang, "burnt") : `${tr(lang, "score")} ${fmt(lang, v, 2)}`;
        return {
          text: `${tr(lang, "cell")} ${c.id}\n${state}`,
          style: { background: "var(--color-paper-2)", color: "var(--color-ink)", border: "1px solid var(--color-rule-2)", borderRadius: "6px", fontFamily: "var(--font-outlier)", fontSize: "13px", padding: "6px 8px" },
        };
      },
    });
  }, [layers, onSelect, data, snap, layer, time, lang]);

  return <div ref={box} className="map" role="application" aria-label="map" />;
}

/** "scooper-2" → "U2" / "helicopter-4" → "H4" */
function airLabel(id: string, lang: Lang): string {
  const [type, n] = id.split("-");
  return `${type === "scooper" ? (lang === "tr" ? "U" : "A") : "H"}${n}`;
}

// ---------- yan paneller ----------
function FireStatus({ data, time, snap, day, lang }: { data: FireData; time: number; snap: number; day: boolean; lang: Lang }) {
  const reached = data.cells.filter((c) => burntBy(c, time)).length;
  const active = data.hotspotH.filter((h) => h <= time && time - h <= ACTIVE_H).length;
  return (
    <section className="panel" aria-labelledby="fs-h">
      <h2 id="fs-h" className="panel__title">{(lang === "tr" && data.meta.event_tr) || data.meta.event}</h2>
      <dl className="facts">
        <dt>{tr(lang, "fireDecision")}</dt><dd className="measured">T+{fmt(lang, data.times[snap], 0)} {tr(lang, "hours")}</dd>
        <dt>{tr(lang, "fireReached")}</dt><dd className="measured">{fmt(lang, reached * 6.25, 0)} ha</dd>
        <dt>{tr(lang, "fireActive")}</dt><dd className="measured">{active}</dd>
        <dt>{tr(lang, "fireAir")}</dt><dd>{tr(lang, day ? "airFlying" : "airGrounded")}</dd>
      </dl>
    </section>
  );
}

function FirePriorityList({ data, snap, time, lang, selected, onSelect }: { data: FireData; snap: number; time: number; lang: Lang; selected: number | null; onSelect: (i: number) => void }) {
  const top = useMemo(() => {
    const p = data.priority[snap];
    return data.cells.filter((c) => p[c.idx] > 0).sort((a, b) => p[b.idx] - p[a.idx]).slice(0, 12);
  }, [data, snap]);
  return (
    <section className="panel" aria-labelledby="fp-h">
      <h2 id="fp-h" className="panel__title">{tr(lang, "priorityList")}</h2>
      <p className="muted small">{tr(lang, "firePriorityNote")}</p>
      <table className="table">
        <thead><tr><th scope="col">#</th><th scope="col">{tr(lang, "cell")}</th><th scope="col" className="num">{tr(lang, "score")}</th><th scope="col">{tr(lang, "why")}</th></tr></thead>
        <tbody>
          {top.map((c, i) => (
            <tr key={c.id} aria-selected={selected === c.idx} className={selected === c.idx ? "is-selected" : ""}>
              <td className="measured">{i + 1}</td>
              <td><button className="linkbtn measured" type="button" onClick={() => onSelect(c.idx)}>{c.id}</button></td>
              <td className="num measured">{fmt(lang, data.priority[snap][c.idx] / 1000, 2)}</td>
              <td><Drivers items={drivers(data, c, snap)} lang={lang} /></td>
            </tr>
          ))}
          {top.length === 0 && <tr><td colSpan={4} className="muted">{tr(lang, "fireNoFront")}</td></tr>}
        </tbody>
      </table>
      <span className="visually-hidden">{time}</span>
    </section>
  );
}

const drivers = (d: FireData, c: FireCell, snap: number): [Key, number][] => [
  ["dThreat", d.threat[snap][c.idx] / 1000], ["dPopulation", c.c_population], ["dBuildings", c.c_buildings], ["dAccess", c.c_access],
];

function Drivers({ items, lang }: { items: [Key, number][]; lang: Lang }) {
  return (
    <span className="drivers" title={items.map(([k, v]) => `${tr(lang, k)} ${fmt(lang, v, 2)}`).join(", ")}>
      {items.map(([k, v]) => (
        <span key={k} className="driver"><span className="driver__track"><span className="driver__bar" style={{ inlineSize: `${Math.round(100 * v)}%` }} /></span>
          <span className="driver__label">{tr(lang, k)} <span className="measured">{fmt(lang, v, 2)}</span></span></span>
      ))}
    </span>
  );
}

function FireCellDetail({ data, c, snap, time, lang, onClose }: { data: FireData; c: FireCell; snap: number; time: number; lang: Lang; onClose: () => void }) {
  const burnt = burntBy(c, time);
  return (
    <section className="panel detail" aria-labelledby="fc-h">
      <div className="panel__head">
        <h2 id="fc-h" className="panel__title">{tr(lang, "cell")} <span className="measured">{c.id}</span></h2>
        <button className="btn" type="button" onClick={onClose}>{tr(lang, "close")}</button>
      </div>
      <div className="detail__reading">
        <span className="reading">{burnt ? tr(lang, "burnt") : fmt(lang, data.priority[snap][c.idx] / 1000, 2)}</span>
      </div>
      {!burnt && <><h3 className="detail__h">{tr(lang, "components")}</h3><Drivers items={drivers(data, c, snap)} lang={lang} /></>}
      <dl className="facts">
        <dt>{tr(lang, "population")}</dt><dd className="measured">{fmt(lang, c.population, 0)}</dd>
        <dt>{tr(lang, "buildingsN")}</dt><dd className="measured">{c.n_buildings}</dd>
        <dt>{tr(lang, "roadDist")}</dt><dd className="measured">{fmt(lang, c.road_m, 0)} m</dd>
        <dt>{tr(lang, "fireFirst")}</dt><dd className="measured">{burnt ? `T+${fmt(lang, c.first_h, 1)}` : "–"}</dd>
        {afterEvent(data, time) && <><dt>{tr(lang, "fireEffis")}</dt><dd className="measured">{c.effis_frac != null ? `${Math.round(100 * c.effis_frac)}%` : "–"}</dd>
        <dt>{tr(lang, "fireDnbr")}</dt><dd className="measured">{c.dnbr_frac != null ? `${Math.round(100 * c.dnbr_frac)}%` : "–"}</dd></>}
      </dl>
    </section>
  );
}

function AircraftTable({ data, sorties, day, lang, onSelect }: { data: FireData; sorties: ReturnType<typeof sortiesAt>; day: boolean; lang: Lang; onSelect: (i: number) => void }) {
  const total = sorties.reduce((n, x) => n + x[4], 0);
  return (
    <section className="panel" aria-labelledby="ac-h">
      <h2 id="ac-h" className="panel__title">{tr(lang, "aircraftTitle")}</h2>
      {!day ? <p className="muted small">{tr(lang, "airGroundedNote")}</p> : (
        <>
          <table className="table table--compact">
            <thead><tr><th scope="col">{tr(lang, "unit")}</th><th scope="col">{tr(lang, "cell")}</th><th scope="col" className="num">{tr(lang, "waterKm")}</th><th scope="col" className="num">{tr(lang, "lph")}</th></tr></thead>
            <tbody>
              {sorties.map((x) => (
                <tr key={x[1]}>
                  <td><span className="chip chip--cool">{airLabel(x[1], lang)}</span> <span className="muted small">{tr(lang, x[2] === "scooper" ? "scooper" : "helicopter")}</span></td>
                  <td><button className="linkbtn measured" type="button" onClick={() => onSelect(x[3])}>{data.cells[x[3]].id}</button></td>
                  <td className="num measured">{fmt(lang, dist(data.water[x[5]], data.cells[x[3]].c), 1)}</td>
                  <td className="num measured">{fmt(lang, x[4], 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small">{tr(lang, "lphTotal")}: <span className="measured">{fmt(lang, total, 0)}</span></p>
        </>
      )}
    </section>
  );
}

// iki nokta arası yaklaşık km (küçük alan, eşdikdörtgen)
function dist(a: LngLat, b: LngLat): number {
  const k = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111.32;
}

// senaryo: doğrulama yerine varsayımlar (tutuşma, rüzgâr, Muğla 2021'den ayarlanan yayılma hızı)
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

function FireScenarioPanel({ data, lang }: { data: FireData; lang: Lang }) {
  const s = data.meta.scenario;
  if (!s) return null;
  const dir = COMPASS[Math.round((((s.wind_to_deg % 360) + 360) % 360) / 45) % 8];
  return (
    <section className="panel scenario" aria-labelledby="fsc-h">
      <h2 id="fsc-h" className="panel__title">{tr(lang, "scenarioTitle")}</h2>
      <p className="small">{tr(lang, "fireScenarioNote")}</p>
      <table className="table table--compact">
        <tbody>
          <tr><td>{tr(lang, "scWind")}</td><td className="num measured">{tr(lang, `dir${dir}` as Key)}</td></tr>
          <tr><td>{tr(lang, "scRate")}</td><td className="num measured">{s.r_head_m_per_h != null ? `${fmt(lang, s.r_head_m_per_h / 1000, 2)} km/${tr(lang, "hShort")}` : "–"}</td></tr>
          <tr><td>{tr(lang, "scLb")}</td><td className="num measured">{fmt(lang, s.lb ?? null, 1)}</td></tr>
        </tbody>
      </table>
    </section>
  );
}

function FireValidationPanel({ data, lang }: { data: FireData; lang: Lang }) {
  const v = data.meta.validation;
  if (!v) return null;
  const pct = (x: number | null | undefined) => (x == null ? "–" : `${Math.round(100 * x)}%`);
  return (
    <section className="panel" aria-labelledby="fv-h">
      <h2 id="fv-h" className="panel__title">{tr(lang, "fireCheck")}</h2>
      <table className="table table--compact">
        <tbody>
          <tr><td>{tr(lang, "vAucThreat")}</td><td className="num measured">{fmt(lang, v.auc_threat, 2)}</td></tr>
          <tr><td>{tr(lang, "vAucBase")}</td><td className="num measured">{fmt(lang, v.auc_baseline, 2)}</td></tr>
          <tr><td>{tr(lang, "vUsefulPri")}</td><td className="num measured">{pct(v.useful_share?.priority)}</td></tr>
          <tr><td>{tr(lang, "vUsefulThr")}</td><td className="num measured">{pct(v.useful_share?.threat_only)}</td></tr>
          <tr><td>{tr(lang, "vExpoPri")}</td><td className="num measured">{fmt(lang, v.exposure_share?.priority, 3)}</td></tr>
          <tr><td>{tr(lang, "vExpoThr")}</td><td className="num measured">{fmt(lang, v.exposure_share?.threat_only, 3)}</td></tr>
          <tr><td>{tr(lang, "vDnbr")}</td><td className="num measured">{fmt(lang, v.dnbr_f1, 2)}</td></tr>
        </tbody>
      </table>
      <p className="muted small">{tr(lang, "fireCheckAfter")} {tr(lang, "fireCheckNote")}</p>
    </section>
  );
}

function FireLegend({ layer, lang, scenario, perimeter }: { layer: FireLayer; lang: Lang; scenario: boolean; perimeter: boolean }) {
  return (
    <div className="legend" aria-label="legend">
      <div className="legend__row"><span>{tr(lang, layer === "priority" ? "lPriority" : "lThreat")}</span><span className="muted small">{tr(lang, "low")}</span><span className="legend__ramp" /><span className="muted small">{tr(lang, "high")}</span></div>
      <div className="legend__row legend__row--wrap">
        <span className="legend__item"><span className="swatch swatch--burnt" />{tr(lang, "burnt")}</span>
        <span className="legend__item"><span className="swatch swatch--fire" />{tr(lang, scenario ? "scFront" : "hotspots")}</span>
        <span className="legend__item"><span className="swatch swatch--water" />{tr(lang, "waterPts")}</span>
        {perimeter && <span className="legend__item"><span className="swatch swatch--perimeter" />{tr(lang, "effisLine")}</span>}
      </div>
    </div>
  );
}
