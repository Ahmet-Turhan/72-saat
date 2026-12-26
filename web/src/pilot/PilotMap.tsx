import { Map as MlMap, type GeoJSONSource, type MapMouseEvent, type MapTouchEvent, NavigationControl, ScaleControl, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import type { LonLat } from "./data";
import { nearestOnLine, simplify } from "./geo";
import { MARK_RATIO, drawMark } from "./marks";
import { buildStyle, draftShape, registerLand, type MapState } from "./style";

setWorkerUrl(workerUrl);
registerLand();
export const MUGLA: [LonLat, LonLat] = [[27.2, 36.28], [29.78, 37.6]];

/** Haritaya dokunulan yer (x, y piksel; `mark`: orada işaret var): yol ve su katmanı yüklü mü (`loaded`; değilse "yol yok" denemez), su mu, yakınında yol var mı (varsa yolun üstündeki nokta ve bilinen adı). */
export interface Pick { x: number; y: number; mark: boolean; at: LonLat; zoom: number; loaded: boolean; water: boolean; road: { at: LonLat; name: string | null } | null }
const lines = (g: GeoJSON.Geometry): LonLat[][] => (g.type === "LineString" ? [g.coordinates as LonLat[]] : g.type === "MultiLineString" ? (g.coordinates as LonLat[][]) : []);
function readPick(m: MlMap, at: LonLat, { x, y }: { x: number; y: number }): Pick {
  const seen = (box: [[number, number], [number, number]], ids: string[]) => m.queryRenderedFeatures(box, { layers: ids.filter((l) => m.getLayer(l)) });
  const hit = seen([[x - 14, y - 14], [x + 14, y + 14]], ["main", "minor", "street", "track"])
    .flatMap((f) => lines(f.geometry).map((l) => ({ p: f.properties, ...nearestOnLine(l, at) }))).sort((a, b) => a.km - b.km)[0];
  const loaded = m.isSourceLoaded("base") && ["water", "main", "minor", "street"].some((l) => m.querySourceFeatures("base", { sourceLayer: l }).length > 0);
  return { x, y, mark: seen([[x - 16, y - 16], [x + 16, y + 16]], ["marks", "closed"]).length > 0, at, zoom: m.getZoom(), loaded, water: seen([[x, y], [x, y]], ["water"]).length > 0, road: hit ? { at: hit.at, name: [hit.p.ref, hit.p.name].filter(Boolean).join(" ") || null } : null };
}

/** Sınır noktasını basılı tutup çekme: fare ve parmak. Kenar ortası çekilirse oraya yeni nokta eklenir. */
function dragPoints(m: MlMap, now: () => LonLat[], done: (r: LonLat[]) => void) {
  const grab = ({ x, y }: { x: number; y: number }, r: number) => (m.getLayer("draft-pt") ? m.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: ["draft-pt"] }) : [])
    .sort((a, b) => Number(a.properties.mid) - Number(b.properties.mid))[0];  // köşe, kenar ortasından önce gelir
  const start = (e: MapMouseEvent | MapTouchEvent) => {
    const touch = e.type === "touchstart";
    if (touch && (e as MapTouchEvent).points.length > 1) return;
    const f = grab(e.point, touch ? 22 : 12);
    if (!f) return;
    e.preventDefault();  // harita kaymasın
    let ring = [...now()], moved = false;
    const i = f.properties.i + (f.properties.mid ? 1 : 0);
    const move = (ev: MapMouseEvent | MapTouchEvent) => {
      const at: LonLat = [ev.lngLat.lng, ev.lngLat.lat];
      ring = f.properties.mid && !moved ? [...ring.slice(0, i), at, ...ring.slice(i)] : ring.map((q, k) => (k === i ? at : q));
      moved = true;
      (m.getSource("draft") as GeoJSONSource | undefined)?.setData(draftShape(ring));
    };
    const end = () => { m.off("mousemove", move); m.off("touchmove", move); removeEventListener("mouseup", end); removeEventListener("touchend", end); if (moved) done(ring); };
    m.on("mousemove", move); m.on("touchmove", move); addEventListener("mouseup", end); addEventListener("touchend", end);
  };
  m.on("mousedown", start); m.on("touchstart", start);
  m.on("mousemove", (e) => { m.getCanvas().style.cursor = grab(e.point, 12) ? "grab" : m.getContainer().dataset.lasso ? "crosshair" : ""; });
  return (p: { x: number; y: number }) => !!grab(p, 12);
}

const MAX_CORNERS = 28;
/** Su alanını basılı tutup çizme. İki parmak ve tekerlek haritayı hareket ettirmeye devam eder. */
function lasso(m: MlMap, on: () => boolean, done: (r: LonLat[]) => void) {
  const start = (e: MapMouseEvent | MapTouchEvent) => {
    if (!on() || (e.type === "touchstart" ? (e as MapTouchEvent).points.length > 1 : (e as MapMouseEvent).originalEvent.button !== 0)) return;
    e.preventDefault();
    let line = [{ ...e.point, x: e.point.x, y: e.point.y, at: [e.lngLat.lng, e.lngLat.lat] as LonLat }];
    const draw = (c: LonLat[]) => (m.getSource("draft") as GeoJSONSource | undefined)?.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: c } });
    const off = () => { m.off("mousemove", move); m.off("touchmove", move); removeEventListener("mouseup", end); removeEventListener("touchend", end); };
    const move = (ev: MapMouseEvent | MapTouchEvent) => {
      if ("points" in ev && ev.points.length > 1) { off(); draw([]); return; }  // ikinci parmak: kaydırma isteniyor
      line.push({ ...ev.point, x: ev.point.x, y: ev.point.y, at: [ev.lngLat.lng, ev.lngLat.lat] });
      if (line.length > 1) draw(line.map((p) => p.at));
    };
    const end = () => {
      off();
      const x = line.map((p) => p.x), y = line.map((p) => p.y);
      if (Math.max(...x) - Math.min(...x) < 12 && Math.max(...y) - Math.min(...y) < 12) { draw([]); return; }  // dokunuş, çizim değil
      for (let px = 3; ; px *= 1.4) { const s = simplify(line, px); if (s.length <= MAX_CORNERS) { line = s; break; } }
      const a = line[0], b = line[line.length - 1];
      if (line.length > 3 && Math.hypot(a.x - b.x, a.y - b.y) < 20) line = line.slice(0, -1);  // uç başlangıca geldi
      if (line.length >= 3) done(line.map((p) => p.at)); else draw([]);
    };
    m.on("mousemove", move); m.on("touchmove", move); addEventListener("mouseup", end); addEventListener("touchend", end);
  };
  m.on("mousedown", start); m.on("touchstart", start);
}

/** Basılı tutma: parmakla yarım saniye, farede sağ tık. Kaydırma, iki parmak ve çizim sırasında sayılmaz. */
function hold(m: MlMap, on: () => boolean, done: (p: Pick) => void) {
  let timer = 0, from = { x: 0, y: 0 }, touched = 0, held = 0;
  const off = () => { clearTimeout(timer); timer = 0; };
  m.on("touchstart", (e) => { off(); touched = Date.now(); if (!on() || e.points.length > 1) return; from = e.point; timer = window.setTimeout(() => { held = Date.now(); done(readPick(m, [e.lngLat.lng, e.lngLat.lat], e.point)); }, 550); });
  m.on("touchmove", (e) => { if (e.points.length > 1 || Math.hypot(e.point.x - from.x, e.point.y - from.y) > 10) off(); });
  m.on("touchend", () => { touched = Date.now(); if (held) held = Date.now(); off(); }); m.on("touchcancel", off); m.on("dragstart", off);
  m.on("contextmenu", (e) => { e.preventDefault(); if (on() && Date.now() - touched > 1500) done(readPick(m, [e.lngLat.lng, e.lngLat.lat], e.point)); });
  return () => Date.now() - held < 700;   // parmak kalkınca gelen dokunuş ayrıca sayılmaz
}

const TILT = 60;
/** 3D'ye eğer ya da kuzeye bakan düz haritaya döndürür. Döndürme yalnız 3D'de açıktır; düzde pusula hep kuzeyi gösterir. */
export function tilt(m: MlMap, on: boolean) {
  if (on) {
    m.setMaxPitch(75);
    m.dragRotate.enable(); m.touchZoomRotate.enableRotation(); m.keyboard.enableRotation();
    // çok yakında yamaç, çok uzakta kabartı seçilmez
    m.easeTo({ pitch: TILT, zoom: Math.min(14, Math.max(m.getZoom(), 11.5)), duration: 800 });
    return;
  }
  m.dragRotate.disable(); m.touchZoomRotate.disableRotation(); m.keyboard.disableRotation();
  m.jumpTo({ pitch: 0, bearing: 0 });
  m.setMaxPitch(0);
}

interface Props extends MapState { onLasso: (r: LonLat[]) => void; onRing: (r: LonLat[]) => void; onPick: (p: Pick) => void; onHold?: (p: Pick) => void; onReady: (m: MlMap | null) => void }

export default function PilotMap(p: Props) {
  const box = useRef<HTMLDivElement>(null), map = useRef<MlMap | null>(null);
  const live = useRef(p);
  live.current = p;

  useEffect(() => {
    if (!box.current) return;
    const m = new MlMap({
      container: box.current, style: buildStyle(p), bounds: MUGLA, minZoom: 4, maxZoom: 20, maxBounds: [[17, 30], [48, 46]], maxPitch: 0,
      attributionControl: { compact: true }, canvasContextAttributes: { preserveDrawingBuffer: true },  // çıktıya harita görüntüsü için
    });
    // harita hep kuzeye bakar: pusula ve yön adları şaşmaz
    m.dragRotate.disable(); m.touchZoomRotate.disableRotation(); m.keyboard.disableRotation();
    m.scrollZoom.setWheelZoomRate(1 / 250);  // tekerlek adımı: varsayılanın neredeyse iki katı
    const onPoint = dragPoints(m, () => live.current.draft, (r) => live.current.onRing(r));
    // katman işaretinin üstünde el imleci: dokununca bilgi kartı açılır
    m.on("mousemove", ({ point: { x, y } }) => {
      if (m.getCanvas().style.cursor) return;
      const ids = [...[...live.current.facilities].map((k) => `p-${k}`), "area-pt"].filter((l) => m.getLayer(l));
      if (ids.length && m.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]], { layers: ids }).length) m.getCanvas().style.cursor = "pointer";
    });
    lasso(m, () => live.current.lasso, (r) => live.current.onLasso(r));
    m.setMissingStyleImageResolver(async (id) => { const img = drawMark(id); if (img && !m.hasImage(id)) m.addImage(id, img, { pixelRatio: MARK_RATIO }); });
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new ScaleControl({ unit: "metric" }), "bottom-right");
    const justHeld = hold(m, () => !!live.current.onHold && !live.current.draft.length && !live.current.lasso, (h) => live.current.onHold?.(h));
    m.on("click", (e) => { if (!onPoint(e.point) && !justHeld()) live.current.onPick(readPick(m, [e.lngLat.lng, e.lngLat.lat], e.point)); });
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(box.current);
    map.current = m;
    p.onReady(m);
    return () => { ro.disconnect(); p.onReady(null); m.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    map.current?.setStyle(buildStyle(p), { diff: true });
    if (box.current) { if (p.lasso) box.current.dataset.lasso = "1"; else delete box.current.dataset.lasso; }
    if (box.current) box.current.dataset.theme = p.theme;  // çıktı alınırken açık temanın uygulandığı buradan anlaşılır
  }, [p.theme, p.info, p.focus, p.sat, p.showLand, p.shade, p.low, p.people, p.ground, p.coast, p.holes, p.facilities, p.fire, p.others, p.draft, p.ahead, p.pin, p.relief, p.exits, p.route, p.own, p.shock, p.areas, p.wet, p.lasso]); // eslint-disable-line react-hooks/exhaustive-deps

  // sınıf adı sabit kalmalı: harita kütüphanesi kendi sınıfını bu öğeye ekler
  return <div ref={box} className="pmap" role="application" aria-label="Muğla haritası" />;
}
