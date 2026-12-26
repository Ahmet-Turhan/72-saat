// Harita stili tek işlevde kurulur; durum değişince MapLibre yalnız farkı uygular.
import { addProtocol, type LayerSpecification, type StyleSpecification, type VariableAnchorOffsetCollectionSpecification } from "maplibre-gl";
import { MARK_COLOR, MARK_KEYS } from "./marks";
import type { Wet } from "./floodLogic";
import { FACILITIES, hasDir, windTo, type Exit, type FacilityKey, type LonLat, type MapInfo, type Report, type Road, type Wind } from "./data";
import { READY } from "./readiness";
import { away, center, kmBearing, ringAt, windArea } from "./geo";

export type Theme = "light" | "dark";
export const LAND = ["Orman", "Makilik", "Otlak", "Tarım", "Yerleşim", "Çıplak arazi"];
interface Colors { land: string[]; bg: string; water: string; road: string; casing: string; main: string; track: string; ink: string; halo: string; bound: string; shadow: string; light: string; fire: string[]; point: string }
export const COLORS: Record<Theme, Colors> = {
  light: { land: ["#8fb981", "#c3cc92", "#e2e6c6", "#f3e2ae", "#d3c4c4", "#e7e0d6"], bg: "#eceee6", water: "#9fc9e2", road: "#ffffff", casing: "#8f8a84", main: "#ffd27a",
    track: "#7a5a38", ink: "#1b2126", halo: "#ffffff", bound: "#4b5560", shadow: "#4c5645", light: "#ffffff", fire: ["#7a0c12", "#c22a1c", "#e35d22", "#f08c2e", "#f6b95a"], point: "#14507f" },
  dark: { land: ["#24452f", "#434a2b", "#383c2c", "#574a28", "#544d55", "#403d3a"], bg: "#1c2220", water: "#17354b", road: "#8d9399", casing: "#111416", main: "#d3a04a",
    track: "#b08b5e", ink: "#f0f2f4", halo: "#121517", bound: "#aab3bb", shadow: "#000000", light: "#6d7a70", fire: ["#ffe2c2", "#ffb873", "#ff8a3d", "#e85a22", "#a83a1a"], point: "#8cc7f5" },
};

/** Arazi karosu sınıf numarası taşır; "arazi://tema/z/x/y" adresi istenen temanın renkleriyle boyanır (0 ve su saydam). */
export function registerLand() {
  addProtocol("arazi", async ({ url }, abort) => {
    const [, theme, near, path] = /^arazi:\/\/(light|dark)\/(yakin\/)?(.+)$/.exec(url)!;
    const cv = new OffscreenCanvas(256, 256), cx = cv.getContext("2d", { willReadFrequently: true })!;
    try {
      const r = await fetch(near ? `/api/map/land/${path}` : `/pilot/arazi/${path}.png`, { signal: abort.signal });
      if (r.ok && r.headers.get("content-type")?.startsWith("image/")) {  // il dışında karo yok: boş kalır
        cx.drawImage(await createImageBitmap(await r.blob()), 0, 0);
        const d = cx.getImageData(0, 0, 256, 256), rgb = COLORS[theme as Theme].land.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
        for (let i = 0; i < d.data.length; i += 4) {
          const c = rgb[d.data[i] - 1];
          if (c) { d.data[i] = c[0]; d.data[i + 1] = c[1]; d.data[i + 2] = c[2]; d.data[i + 3] = 255; } else d.data[i + 3] = 0;
        }
        cx.putImageData(d, 0, 0);
      }
    } catch (e) { if (abort.signal.aborted) throw e; }  // arazi gelmezse altlık yine çalışır
    return { data: await createImageBitmap(cv) };
  });
}

export interface MapState {
  focus: string | null;  // sınırı kalın çizilen ilçe; diğerleri uzaktan bakınca soluk
  relief: boolean;  // 3D arazi
  theme: Theme; info: MapInfo; sat: boolean; showLand: boolean; shade: boolean; low: boolean; people?: boolean; ground: boolean; coast: boolean; holes: boolean; facilities: Set<FacilityKey>;
  fire: { point: LonLat; shape: LonLat[]; drawn: boolean; wind: Wind | null; roads: Road[] } | null; others: LonLat[]; draft: LonLat[];
  exits: { risk: Exit[]; cut: Exit[] } | null;  // tek çıkış yolları ve yolsuz kalan yerler
  /** Yangında yalnız mahalleden gelen bildirimler (merkez, kuşak ve yollar boş). */
  shock: { at: LonLat | null; label: string; rings: LonLat[][]; reports: Report[]; roads: Road[] } | null;  // deprem ve sel: bildirimler; depremde merkez ve kuşak sınırları da
  wet: Wet | null; lasso: boolean;  // sel: boyanan su; serbest çizim açık mı
  areas: { name: string; lon: number; lat: number; own?: number; mark?: "low" | "up" }[];  // toplanma alanları; own: elle eklenen, low: tsunamide gidilmez, up: yüksek yer
  route: { line: LonLat[]; label: string } | null;  // seçilen su, itfaiye ya da çıkış yolu
  own: { name: string; lon: number; lat: number }[];  // elle eklenen su noktaları
  pin: { name: string; at: LonLat } | null;  // aranıp bulunan yer
  ahead: { name: string; at: LonLat; state?: string }[];  // numaralı yerler: yangında rüzgârın ittiği yöndekiler, depremde kontrol sırası (state: bildirim)
}
type Fire = NonNullable<MapState["fire"]>;
const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const poly = (rings: LonLat[][], properties: object = {}): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "MultiPolygon", coordinates: rings.map((r) => [r]) } });
const pt = (x: number, y: number, properties: object): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: [x, y] } });
const DATA_BOX: [number, number, number, number] = [27.15, 36.25, 29.85, 37.65];  // üretilen haritanın kapsamı (scripts/build_pilot_map.py)
const NEAR_BOX: [number, number, number, number] = [28.8281, 36.4566, 29.4434, 36.8445];  // ayrıntılı bölge: Göcek - Seydikemer (scripts/build_basemap.py)
const USE: Record<Theme, Record<string, string>> = {
  light: { work: "#dcd2df", closed: "#e2c8c8", park: "#cbe0ae", pitch: "#a6ce8c", beach: "#f7e6a6", bina: "#bfa9a0", "bina-c": "#8b776e", sera: "#e2f0f0", "sera-c": "#93bcc0" },
  dark: { work: "#4a4350", closed: "#553b3b", park: "#35502f", pitch: "#3f6636", beach: "#6b6038", bina: "#7d6e73", "bina-c": "#a5959b", sera: "#48626a", "sera-c": "#6b8a92" },
};
const ROUTE: Record<Theme, string> = { light: "#0b5fa5", dark: "#7cc4ff" };
/** Sondajda sıvılaşma: yok, düşük, orta ve üstü. Açıktan koyuya, renk körlüğünde de ayrılır. */
const HOLE = ["#ffffff", "#ffc233", "#c2182b"];
const AREA: Record<Theme, string> = { light: "#1d6b3a", dark: "#86d6a0" };  // toplanma alanı
const EXIT: Record<Theme, string> = { light: "#6b1fa0", dark: "#d9a6ff" };  // yangın kırmızısından ve ana yol sarısından ayrı
/** Tesis katmanı açıkken aynı yer ikinci kez yazılmaz. */
const SAME: Partial<Record<FacilityKey, string[]>> = { fire_station: ["İtfaiye", "İtfaiye (yeri yaklaşık)"], hospital: ["Hastane", "Sağlık ocağı, klinik"], school: ["Okul"] };
export const RINGS_KM = [1, 3, 5];
/** Hesap değil, geometri: mesafe halkaları ve rüzgârın yönü belliyse ittiği yön (±45°). */
function windShapes({ shape, wind }: Fire): GeoJSON.FeatureCollection {
  const line = (c: LonLat[], properties: object): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "LineString", coordinates: c } });
  const out = RINGS_KM.map((km) => line(ringAt(shape, km), { k: "ring", label: `${km} km` }));
  if (hasDir(wind)) {
    const to = wind.from_deg + 180, from = center(shape), tip = away(from, to, 4);
    out.unshift(poly([windArea(shape, to, RINGS_KM[2])], { k: "cone" }));
    out.push(pt(...away(from, to, 4.3), { k: "tip", label: `Rüzgâr yangını\n${windTo(wind)} itiyor` }));
    out.push(line([from, tip], { k: "arrow" }), line([away(tip, to + 150, 0.45), tip, away(tip, to - 150, 0.45)], { k: "arrow" }));
  }
  // yön adları yangının çevresinde: haritaya bakan kişi kuzeyi aramaz
  ["KUZEY", "DOĞU", "GÜNEY", "BATI"].forEach((label, i) => out.push(pt(...away(center(shape), i * 90, 1.2 + distFromCenter(shape, i * 90)), { k: "side", label })));
  return fc(out);
}
const distFromCenter = (shape: LonLat[], deg: number) => Math.max(0, ...shape.map((p) => { const d = kmBearing(center(shape), p); return d.km * Math.cos(((d.deg - deg) * Math.PI) / 180); }));
/** Olay açılınca haritanın sığdıracağı kutu: rüzgâr yönünde 5 km, diğer yönlerde 1,5 km; yön yoksa her yönde 3 km. */
export function fireBounds({ shape, wind }: Pick<Fire, "shape" | "wind">, also: LonLat[] = []): [LonLat, LonLat] {
  const p = ringAt(shape, hasDir(wind) ? 1.5 : 3).concat(hasDir(wind) ? windArea(shape, wind.from_deg + 180, RINGS_KM[2]) : [], also);
  return boundsOf(p);
}
export function boundsOf(p: LonLat[]): [LonLat, LonLat] {
  const x = p.map((q) => q[0]), y = p.map((q) => q[1]);
  return [[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]];
}

/** Çizilen sınır: köşe noktaları (i) ve kenar ortası tutamaçları (mid). İkisi de sürüklenir. */
export function draftShape(r: LonLat[]): GeoJSON.FeatureCollection {
  const next = (i: number) => r[(i + 1) % r.length];
  return fc([{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...r, r[0]]] } },
    ...r.map(([x, y], i) => pt((x + next(i)[0]) / 2, (y + next(i)[1]) / 2, { mid: true, i })), ...r.map(([x, y], i) => pt(x, y, { mid: false, i }))]);
}

const KIND_SHORT: Partial<Record<Report["kind"], string>> = { trapped: "Mahsur", flooded: "Su baskını", landslide: "Heyelan", collapse: "Yıkık bina", fire: "Yangın", smoke: "Duman", unreached: "Ulaşılamadı" };
/** Yer adının deneyeceği konumlar: önce noktanın dibi; işaret etiketi orayı kapatıyorsa biraz ötesi. */
const NAME_SPOTS: VariableAnchorOffsetCollectionSpecification = ["left", [0.75, 0], "right", [-0.75, 0], "top", [0, 0.6], "bottom", [0, -0.6], "bottom", [0, -1.9], "top", [0, 1.9], "left", [3.4, 0], "right", [-3.4, 0], "bottom-left", [0.5, -1.9], "top-left", [0.5, 1.9]];
/** İşaretin türünden kaç tane var: kümede sayaç, tek işarette 1 ya da 0. */
const tally = (k: string) => ["coalesce", ["get", `c_${k}`], ["case", ["==", ["get", "k"], k], 1, 0]];
export function buildStyle(s: MapState): StyleSpecification {
  const c = COLORS[s.theme], light = !s.sat;
  const desk = !!s.shock && !s.fire, blue = light && s.theme === "light" ? "#0b5fd6" : "#5aa9ff", dc = desk || s.lasso ? blue : c.fire[1];  // dc: çizim rengi
  const ink = s.sat ? "#ffffff" : c.ink, halo = s.sat ? "#101416" : c.halo;
  const wind = s.fire, closed = s.fire?.roads ?? s.shock?.roads ?? [];
  const layers: LayerSpecification[] = [{ id: "bg", type: "background", paint: { "background-color": c.bg } }];
  const add = (...l: LayerSpecification[]) => layers.push(...l);
  const use = USE[s.theme], ofK = (...k: string[]) => ["match", ["get", "k"], ...k.slice(0, -1).flatMap((n) => [n, use[n] ?? n]), k.at(-1)!] as never;
  if (!s.sat) add({ id: "far-sea-in", type: "fill", source: "far", maxzoom: 6, filter: ["==", ["get", "k"], "deniz-ic"], paint: { "fill-color": c.water, "fill-antialias": false } },
    { id: "far-sea", type: "fill", source: "far", filter: ["==", ["get", "k"], "deniz"], paint: { "fill-color": c.water, "fill-antialias": false } });
  if (s.sat) add({ id: "sat", type: "raster", source: "sat" });
  else if (s.showLand) add({ id: "land", type: "raster", source: "land", paint: { "raster-opacity": 1, "raster-fade-duration": 0 } },
    { id: "land-near", type: "raster", source: "land-near", minzoom: 12.5, paint: { "raster-fade-duration": 0 } });
  if (!s.sat) add({ id: "use", type: "fill", source: "detail", "source-layer": "use", minzoom: 13, paint: { "fill-color": ofK("work", "closed", "park", "pitch", "beach", "rgba(0,0,0,0)"), "fill-opacity": 0.75 } });
  if (s.shade) add({ id: "shade", type: "hillshade", source: "dem", minzoom: 8, paint: { "hillshade-exaggeration": s.sat ? 0.25 : 0.45, "hillshade-shadow-color": c.shadow, "hillshade-highlight-color": c.light, "hillshade-accent-color": c.shadow } });
  if (s.people) add({ id: "people", type: "raster", source: "people", paint: { "raster-opacity": 0.62, "raster-resampling": "nearest", "raster-fade-duration": 0 } });
  if (s.low) add({ id: "low", type: "raster", source: "low", paint: { "raster-opacity": s.theme === "light" && !s.sat ? 0.24 : 0.34, "raster-brightness-min": s.theme === "light" && !s.sat ? 0 : 0.45, "raster-fade-duration": 0 } });
  if (s.ground) add({ id: "ground", type: "raster", source: "ground", paint: { "raster-opacity": light && s.theme === "light" ? 0.46 : 0.5, "raster-brightness-min": light && s.theme === "light" ? 0 : 0.3, "raster-fade-duration": 0 } });
  if (s.coast) add({ id: "coast", type: "raster", source: "coast", paint: { "raster-opacity": 0.5, "raster-brightness-min": s.theme === "light" && !s.sat ? 0 : 0.35, "raster-fade-duration": 0 } });
  // uyduda saydam durur: işaretlenen yerin su olup olmadığı bu katmandan sorulur
  add({ id: "water", type: "fill", source: "base", "source-layer": "water", paint: { "fill-color": c.water, "fill-opacity": light ? 1 : 0 } });
  if (light) for (const [k, minzoom] of [["river", 9], ["stream", 12]] as const) add({ id: k, type: "line", source: "base", "source-layer": k, minzoom, paint: { "line-color": c.water, "line-width": k === "river" ? 1.6 : 1 } });
  const w = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 9, a, 15, b] as never;
  const road = (id: string, k: string, minzoom: number, color: string, width: never, extra: object = {}): LayerSpecification =>
    ({ id, type: "line", source: "base", "source-layer": k, minzoom, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": width, ...extra } });
  add({ id: "building", type: "fill", source: "detail", "source-layer": "building", minzoom: 14, paint: s.sat ? { "fill-color": "rgba(0,0,0,0)", "fill-outline-color": "rgba(255,255,255,0.55)" }
    : { "fill-color": ofK("sera", use.bina), "fill-outline-color": ["match", ["get", "k"], "sera", use["sera-c"], use["bina-c"]] } });
  add(
    road("track", "track", 11.5, s.sat ? "#f2d9b5" : c.track, w(0.6, 1.6), { "line-dasharray": [3, 2] }),
    road("street-c", "street", 12.5, c.casing, w(1, 4)), road("minor-c", "minor", 11.5, c.casing, w(1.2, 5)),
    road("street", "street", 11.5, c.road, w(0.5, 2.8)), road("minor", "minor", 9.5, c.road, w(0.7, 3.6)),
    road("main-c", "main", 0, c.casing, w(2.4, 9)), road("main", "main", 0, c.main, w(1.4, 6.5)),
    ...(s.focus ? [{ id: "focus-fade", type: "fill", source: "districts", maxzoom: 12, filter: ["!=", ["get", "name"], s.focus], paint: { "fill-color": s.sat ? "#101416" : c.bg, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 9.5, s.sat ? 0.35 : 0.42, 12, 0] } } as LayerSpecification] : []),
    { id: "district", type: "line", source: "districts", maxzoom: 14.5, paint: { "line-color": s.sat ? "#ffffff" : c.bound, "line-width": 1.6, "line-dasharray": [4, 2] } },
    { id: "far-line", type: "line", source: "far", maxzoom: 7.5, filter: ["in", ["get", "k"], ["literal", ["il", "ulke"]]], paint: { "line-color": s.sat ? "#ffffff" : c.bound, "line-width": ["match", ["get", "k"], "ulke", 1.4, 0.7], "line-opacity": 0.6 } },
    { id: "province", type: "line", source: "province", maxzoom: 14.5, paint: { "line-color": s.sat ? "#ffffff" : c.ink, "line-width": 2.4 } },
    ...(s.focus ? ([["focus-c", halo, 7], ["focus-l", s.sat ? "#8cc7f5" : c.point, 3.6]] as const).map(([id, color, width]): LayerSpecification => ({ id, type: "line", source: "districts", maxzoom: 12, filter: ["==", ["get", "name"], s.focus!], layout: { "line-join": "round" }, paint: { "line-color": color, "line-width": width, "line-opacity": ["interpolate", ["linear"], ["zoom"], 10.2, 1, 11.6, 0] } })) : []),
    { id: "hood", type: "line", source: "hoods", minzoom: 11, maxzoom: 15, paint: { "line-color": s.sat ? "#ffffff" : c.bound, "line-width": 1, "line-opacity": 0.6, "line-dasharray": [2, 2] } },
  );
  if (s.wet) add(
    { id: "wet-hood", type: "fill", source: "wet", filter: ["==", ["get", "k"], "hood"], paint: { "fill-color": blue, "fill-opacity": ["case", ["get", "whole"], 0.34, 0.08] } },
    { id: "wet-hood-l", type: "line", source: "wet", filter: ["==", ["get", "k"], "hood"], paint: { "line-color": blue, "line-width": ["case", ["get", "whole"], 2.8, 1.8] } },
    { id: "wet-area", type: "fill", source: "wet", filter: ["==", ["get", "k"], "area"], paint: { "fill-color": blue, "fill-opacity": 0.5 } },
    { id: "wet-area-c", type: "line", source: "wet", filter: ["==", ["get", "k"], "area"], layout: { "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 6 } },
    { id: "wet-area-l", type: "line", source: "wet", filter: ["==", ["get", "k"], "area"], layout: { "line-join": "round" }, paint: { "line-color": blue, "line-width": 3.2 } },
    { id: "wet-spot", type: "circle", source: "wet", filter: ["==", ["get", "k"], "spot"], paint: { "circle-radius": 24, "circle-color": blue, "circle-opacity": 0.3, "circle-stroke-color": blue, "circle-stroke-width": 2.5 } });
  if (s.exits) add(
    { id: "exit-c", type: "line", source: "exits", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": halo, "line-width": 9 } },
    { id: "exit", type: "line", source: "exits", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": EXIT[s.sat ? "dark" : s.theme], "line-width": 5 } });
  if (wind) add(
    { id: "w-cone", type: "fill", source: "wind", filter: ["==", ["get", "k"], "cone"], paint: { "fill-color": c.fire[2], "fill-opacity": 0.22 } },
    { id: "w-ring", type: "line", source: "wind", filter: ["==", ["get", "k"], "ring"], paint: { "line-color": ink, "line-width": 1.4, "line-dasharray": [3, 3] } },
    { id: "w-arrow", type: "line", source: "wind", filter: ["==", ["get", "k"], "arrow"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": c.fire[1], "line-width": 4 } },
    { id: "w-label", type: "symbol", source: "wind-text", filter: ["==", ["get", "k"], "ring"], layout: { "symbol-placement": "line", "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 13, "symbol-spacing": 400 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } },
    { id: "w-side", type: "symbol", source: "wind-text", filter: ["==", ["get", "k"], "side"], layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-letter-spacing": 0.08 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2.4 } });
  for (const f of FACILITIES) if (s.facilities.has(f.key)) add(
    { id: `p-${f.key}`, type: "circle", source: `p-${f.key}`, minzoom: f.key === "fire_station" ? 8 : 5, paint: { "circle-radius": f.many ? ["interpolate", ["linear"], ["zoom"], 8, 2.5, 11, 5, 12.5, 9] : ["step", ["zoom"], 3.5, 8, f.key === "heli" ? 11 : 9], "circle-color": ["case", ["has", "approx"], c.halo, c.point], "circle-stroke-color": ["case", ["has", "approx"], c.point, c.halo], "circle-stroke-width": ["case", ["has", "approx"], 2.5, 1.5] } },
    { id: `pl-${f.key}`, type: "symbol", source: `p-${f.key}-text`, minzoom: f.many ? 12.2 : 8, layout: f.key === "heli" ? { "icon-image": ["case", ["has", "approx"], `heli|${c.point}`, `heli|${c.halo}`], "icon-allow-overlap": true } : { "text-field": f.letter, "text-font": ["Noto Sans Bold"], "text-size": 11, "text-allow-overlap": true }, paint: { "text-color": ["case", ["has", "approx"], c.point, c.halo] } },
    { id: `pn-${f.key}`, type: "symbol", source: `p-${f.key}-text`, minzoom: f.many ? 13.5 : 12, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 11.5, "text-variable-anchor": ["top", "bottom", "left", "right"], "text-radial-offset": 1.1, "text-max-width": 9 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.8 } });
  // yer adları önem sırasıyla açılır: hastane, okul önce; mağaza ve kafe en yakında
  const hidden = [...s.facilities].flatMap((k) => SAME[k] ?? []);
  ([[0, 13], [1, 14.3], [2, 15.6], [3, 16.6]] as const).forEach(([rank, minzoom]) => add({ id: `poi-${rank}`, type: "symbol", source: "detail", "source-layer": "poi", minzoom,
    filter: ["all", ["==", ["get", "rank"], rank], ["!", ["in", ["get", "kind"], ["literal", hidden]]]] as never,
    layout: { "text-field": ["format", "● ", { "font-scale": 0.8 }, ["get", "name"], {}], "text-font": ["Noto Sans Regular"], "text-size": rank < 2 ? 12.5 : 11.5, "text-max-width": 9, "text-padding": 4 },
    paint: { "text-color": s.sat ? "#ffffff" : rank < 2 ? c.point : ink, "text-halo-color": halo, "text-halo-width": 1.7 } }));
  add({ id: "house-no", type: "symbol", source: "detail", "source-layer": "building", minzoom: 17, filter: ["has", "no"], layout: { "text-field": ["get", "no"], "text-font": ["Noto Sans Regular"], "text-size": 11 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.4 } });
  const label = (id: string, kinds: string[], minzoom: number, size: number, bold: boolean): LayerSpecification => ({
    id, type: "symbol", source: "places", minzoom, filter: ["in", ["get", "kind"], ["literal", kinds]] as never,
    layout: { "text-field": ["get", "name"], "text-font": [bold ? "Noto Sans Bold" : "Noto Sans Regular"], "text-size": ["interpolate", ["linear"], ["zoom"], minzoom, size - 1.5, 15, size + 3], "text-padding": 2, "text-variable-anchor": ["center", "top", "bottom", "left", "right"], "text-radial-offset": 0.3 },
    paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.8 },
  });
  add(
    { id: "sea", type: "symbol", source: "base", "source-layer": "bay", minzoom: 10, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Italic"], "text-size": 12 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.2 } },
    { id: "far-name", type: "symbol", source: "far", maxzoom: 7.5, filter: ["==", ["get", "k"], "ad"], layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.6, "text-opacity": 0.8 } },
    label("town-far", ["city", "town"], 7.5, 16, true),
    { id: "l-spot", type: "symbol", source: "spots", minzoom: 13, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Italic"], "text-size": 12, "text-padding": 2 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.6 } },
    label("l-hamlet", ["hamlet"], 11.5, 12, false), label("l-hood", ["neighbourhood", "quarter"], 10.3, 13, false), label("l-suburb", ["suburb"], 10.8, 13, false), label("l-village", ["village"], 9, 14, true));
  for (const [k, z] of [["street", 14.2], ["minor", 13.5], ["main", 13.5]] as const) add({ id: `n-${k}`, type: "symbol", source: "base", "source-layer": k, minzoom: z, filter: ["has", "name"], layout: { "symbol-placement": "line", "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 11.5, "symbol-spacing": 260 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.6 } });
  if (wind) add({ id: "w-tip", type: "symbol", source: "wind-text", filter: ["==", ["get", "k"], "tip"], layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 14, "text-variable-anchor": ["left", "right", "top", "bottom"], "text-radial-offset": 0.6, "text-justify": "auto" }, paint: { "text-color": s.sat ? "#ffffff" : s.theme === "light" ? c.fire[0] : c.fire[1], "text-halo-color": halo, "text-halo-width": 2.4 } });
  add({ id: "road-name", type: "symbol", source: "base", "source-layer": "main", minzoom: 10, filter: ["has", "ref"], layout: { "symbol-placement": "line", "text-field": ["get", "ref"], "text-font": ["Noto Sans Bold"], "text-size": 11, "symbol-spacing": 350 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } });
  if (s.fire?.drawn && !s.draft.length) add({ id: "area", type: "fill", source: "area", paint: { "fill-color": c.fire[1], "fill-opacity": 0.35 } }, { id: "area-line", type: "line", source: "area", paint: { "line-color": c.fire[1], "line-width": 3 } });
  // toplanma alanları numaralı yer adlarının altında kalır
  if (s.areas.length) add(
    { id: "area-pt", type: "circle", source: "areas", minzoom: 9, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 2.5, 12, 5, 13.5, 9], "circle-color": ["match", ["get", "mark"], "low", "#c2182b", "up", "#0b3f8c", "own", halo, AREA[s.sat ? "dark" : s.theme]], "circle-stroke-color": ["match", ["get", "mark"], "own", AREA[s.sat ? "dark" : s.theme], "low", "#ffffff", "up", "#ffffff", halo], "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 9, 1, 13, 2] } },
    { id: "area-t", type: "symbol", source: "areas-text", minzoom: 12.8, layout: { "text-field": ["match", ["get", "mark"], "low", "×", "up", "Y", "T"], "text-font": ["Noto Sans Bold"], "text-size": ["match", ["get", "mark"], "low", 15, 10.5], "text-allow-overlap": true }, paint: { "text-color": ["match", ["get", "mark"], "own", AREA[s.sat ? "dark" : s.theme], "low", "#ffffff", "up", "#ffffff", halo] } },
    { id: "area-n", type: "symbol", source: "areas-text", minzoom: 13.8, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 12.5, "text-offset": [0, 0.9], "text-anchor": "top" }, paint: { "text-color": AREA[s.sat ? "dark" : s.theme], "text-halo-color": halo, "text-halo-width": 2.2 } });
  // rüzgârın ittiği yöndeki yerler listedeki numarayla işaretlenir
  // masada: küçük nokta ve "3 Çalış" yazısı; yazı işaretlere çarparsa başka yana geçer
  if (s.ahead.length && desk) add({ id: "ahead", type: "circle", source: "ahead", paint: { "circle-radius": 6, "circle-color": ["match", ["get", "k"], ...MARK_KEYS.flatMap((k) => [k, MARK_COLOR[k]]), "#171c20"] as never, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } },
    { id: "ahead-name", type: "symbol", source: "ahead-text", layout: { "text-field": ["concat", ["get", "n"], ". ", ["get", "name"]], "text-font": ["Noto Sans Bold"], "text-size": 15.5, "text-variable-anchor-offset": NAME_SPOTS, "text-padding": 1 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2.4 } });
  else if (s.ahead.length) add({ id: "ahead", type: "circle", source: "ahead", paint: { "circle-radius": 13, "circle-color": ["match", ["get", "k"], "", c.fire[1], "none", "#171c20", "unreached", "#5b4a00", "#b3261e"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } },
    { id: "ahead-n", type: "symbol", source: "ahead-text", layout: { "text-field": ["get", "n"], "text-font": ["Noto Sans Bold"], "text-size": 14, "text-allow-overlap": true }, paint: { "text-color": ["match", ["get", "k"], "", s.theme === "light" ? "#ffffff" : "#1b0d06", "#ffffff"] } },
    { id: "ahead-name", type: "symbol", source: "ahead-text", layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 15, "text-variable-anchor": ["left", "right", "top", "bottom"], "text-radial-offset": 1.25, "text-allow-overlap": false }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2.4 } });
  if (s.draft.length || s.lasso) add({ id: "draft-fill", type: "fill", source: "draft", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": dc, "fill-opacity": 0.25 } }, { id: "draft-line", type: "line", source: "draft", paint: { "line-color": dc, "line-width": 3, "line-dasharray": [2, 1.5] } },
    { id: "draft-pt", type: "circle", source: "draft", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": ["case", ["get", "mid"], 5, 9], "circle-color": "#ffffff", "circle-opacity": ["case", ["get", "mid"], 0.75, 1], "circle-stroke-color": dc, "circle-stroke-width": ["case", ["get", "mid"], 1.5, 3.5] } });
  if (s.shock?.at) add(
    { id: "q-ring", type: "line", source: "shock", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": ink, "line-width": 1.6, "line-dasharray": [3, 3] } },
    { id: "q-epi-2", type: "circle", source: "shock", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 20, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": ink, "circle-stroke-width": 2 } },
    { id: "q-epi-1", type: "circle", source: "shock", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 12, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": ink, "circle-stroke-width": 2.5 } },
    { id: "q-epi", type: "circle", source: "shock", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 5, "circle-color": ink, "circle-stroke-color": halo, "circle-stroke-width": 1.5 } },
    { id: "q-name", type: "symbol", source: "shock-text", filter: ["==", ["geometry-type"], "Point"], layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 14, "text-offset": [0, 1.7], "text-anchor": "top", "text-allow-overlap": true }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2.4 } });
  if (s.holes) add({ id: "holes", type: "circle", source: "holes", minzoom: 10.5, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 3.5, 14, 7], "circle-color": ["match", ["get", "k"], 0, HOLE[0], 1, HOLE[1], HOLE[2]], "circle-stroke-color": "#171c20", "circle-stroke-width": 2 } });
  if (s.shock) add(
    { id: "fine", type: "circle", source: "fine", paint: { "circle-radius": 5, "circle-color": MARK_COLOR.ok, "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5 } },
    { id: "marks", type: "symbol", source: "marks", layout: { "icon-image": ["concat", "pm|", ...MARK_KEYS.map((k) => ["case", [">", tally(k), 0], ["concat", `${k}:`, ["to-string", tally(k)], "|"], ""])] as never, "icon-allow-overlap": true, "icon-padding": 1,
      "text-field": ["step", ["zoom"], "", 13.5, ["coalesce", ["get", "label"], ""]] as never, "text-font": ["Noto Sans Bold"], "text-size": 12.5, "text-variable-anchor": ["top", "bottom", "left", "right"], "text-radial-offset": 1.5, "text-optional": true },
      paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } });
  if (closed.length && !desk) add({ id: "closed", type: "circle", source: "closed", paint: { "circle-radius": 12, "circle-color": "#b3261e", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } },
    { id: "closed-x", type: "symbol", source: "closed-text", layout: { "text-field": "X", "text-font": ["Noto Sans Bold"], "text-size": 14, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#ffffff" } },
    { id: "closed-name", type: "symbol", source: "closed-text", layout: { "text-field": ["concat", "Kapalı: ", ["get", "name"]], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, 1.7] }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } });
  if (s.others.length) add({ id: "others", type: "circle", source: "others", paint: { "circle-radius": 7, "circle-color": c.halo, "circle-stroke-color": c.fire[1], "circle-stroke-width": 3 } });
  if (s.fire && !s.fire.drawn) add({ id: "ign-ring", type: "circle", source: "ign", paint: { "circle-radius": 15, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": c.fire[1], "circle-stroke-width": 3 } },
    { id: "ign", type: "circle", source: "ign", paint: { "circle-radius": 7, "circle-color": c.fire[1], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });
  if (s.exits) add(
    { id: "cut", type: "circle", source: "exits", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 17, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": EXIT[s.sat ? "dark" : s.theme], "circle-stroke-width": 4 } },
    { id: "cut-t", type: "symbol", source: "exits-text", filter: ["==", ["geometry-type"], "Point"], layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, 1.7], "text-anchor": "top" }, paint: { "text-color": EXIT[s.sat ? "dark" : s.theme], "text-halo-color": halo, "text-halo-width": 2.4 } });
  if (s.route) add(
    { id: "route-c", type: "line", source: "route", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": halo, "line-width": 10 } },
    { id: "route", type: "line", source: "route", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ROUTE[s.sat ? "dark" : s.theme], "line-width": 5.5 } },
    { id: "route-pt", type: "circle", source: "route", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 7, "circle-color": ROUTE[s.sat ? "dark" : s.theme], "circle-stroke-color": halo, "circle-stroke-width": 2.5 } },
    { id: "route-t", type: "symbol", source: "route-text", filter: ["has", "label"], layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, 0.9], "text-anchor": "top", "text-allow-overlap": true }, paint: { "text-color": ROUTE[s.sat ? "dark" : s.theme], "text-halo-color": halo, "text-halo-width": 2.4 } });
  if (s.own.length) add(
    { id: "own", type: "circle", source: "own", minzoom: 9, paint: { "circle-radius": 6, "circle-color": ROUTE[s.sat ? "dark" : s.theme], "circle-stroke-color": halo, "circle-stroke-width": 2 } },
    { id: "own-t", type: "symbol", source: "own-text", minzoom: 12, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12, "text-offset": [0, 0.8], "text-anchor": "top" }, paint: { "text-color": ROUTE[s.sat ? "dark" : s.theme], "text-halo-color": halo, "text-halo-width": 2 } });
  if (s.pin) add({ id: "pin", type: "circle", source: "pin", paint: { "circle-radius": 10, "circle-color": c.point, "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } },
    { id: "pin-name", type: "symbol", source: "pin-text", layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 15, "text-offset": [0, 1.3], "text-anchor": "top", "text-allow-overlap": true }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2.6 } });

  const sources: StyleSpecification["sources"] = {
    base: { type: "vector", tiles: [`${location.origin}/api/map/vector/{z}/{x}/{y}`], minzoom: 6, maxzoom: 13, bounds: DATA_BOX, attribution: "© OpenStreetMap katkıcıları (ODbL)" },
    detail: { type: "vector", tiles: [`${location.origin}/api/map/detail/{z}/{x}/{y}`], minzoom: 13, maxzoom: 14, bounds: DATA_BOX, attribution: "Binalar: Microsoft (ODbL). Yer adları: Overture Maps" },
    far: { type: "geojson", data: `${location.origin}/pilot/genel.json`, attribution: "Natural Earth" },
    dem: { type: "raster-dem", tiles: [`${location.origin}/api/map/dem/{z}/{x}/{y}`], encoding: "terrarium", tileSize: 256, minzoom: 6, maxzoom: 12, bounds: DATA_BOX, attribution: "Yükseklik: Mapzen/AWS Terrain Tiles" },
    // 3D arazi ile gölge ayrı kaynaktan okur: aynı kaynağı paylaşınca karolar birbirini bekletir
    ...(s.relief && { relief: { type: "raster-dem", tiles: [`${location.origin}/api/map/dem/{z}/{x}/{y}`], encoding: "terrarium", tileSize: 256, minzoom: 6, maxzoom: 12, bounds: DATA_BOX } as const }),
    province: { type: "geojson", data: fc([poly(s.info.province)]) },
    districts: { type: "geojson", data: fc(s.info.districts.map((d) => poly(d.rings, { name: d.name }))) },
    places: { type: "geojson", data: fc(s.info.places.filter((p) => !s.ahead.some((a) => a.at[0] === p[2] && a.at[1] === p[3])).map(([name, kind, x, y]) => pt(x, y, { name, kind }))) },
    spots: { type: "geojson", data: fc(s.info.spots.map(([name, x, y]) => pt(x, y, { name }))) },
    hoods: { type: "geojson", data: fc(s.info.boundaries.map((b) => poly(b.rings, { name: b.name }))), attribution: "Arazi örtüsü: © ESA WorldCover 2021 (Copernicus Sentinel)" },
  };
  // köşeler scripts/build_lowland.py çıktısından
  if (s.people) sources.people = { type: "image", url: `${location.origin}/pilot/nufus.png`, coordinates: [[27.070312, 37.71859], [29.882812, 37.71859], [29.882812, 36.244273], [27.070312, 36.244273]] };
  if (s.low) sources.low = { type: "image", url: `${location.origin}/pilot/alcak.png`, coordinates: [[27.070312, 37.71859], [29.882812, 37.71859], [29.882812, 36.244273], [27.070312, 36.244273]] };
  if (s.coast) sources.coast = { type: "image", url: `${location.origin}/pilot/kiyi.png`, coordinates: [[27.070312, 37.71859], [29.882812, 37.71859], [29.882812, 36.244273], [27.070312, 36.244273]] };
  if (s.ground) sources.ground = { type: "image", url: `${location.origin}/pilot/zemin.png`, coordinates: [[27.070312, 37.71859], [29.882812, 37.71859], [29.882812, 36.244273], [27.070312, 36.244273]] };
  if (s.sat) sources.sat = { type: "raster", tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"], tileSize: 256, maxzoom: 15, attribution: "Uydu: Sentinel-2 cloudless 2024, EOX (CC BY-NC-SA 4.0)" };
  if (s.showLand && !s.sat) sources.land = { type: "raster", tiles: [`arazi://${s.theme}/{z}/{x}/{y}`], tileSize: 256, minzoom: 6, maxzoom: 12, bounds: DATA_BOX };
  if (s.showLand && !s.sat) sources["land-near"] = { type: "raster", tiles: [`arazi://${s.theme}/yakin/{z}/{x}/{y}`], tileSize: 256, minzoom: 13, maxzoom: 14, bounds: NEAR_BOX };
  if (s.exits) sources.exits = { type: "geojson", data: fc([
    ...s.exits.risk.flatMap((e) => e.road!.lines).map((c): GeoJSON.Feature => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: c } })),
    ...s.exits.cut.map((e) => pt(e.at[0], e.at[1], { label: `${e.name}: araç yolu kapalı` }))]) };
  if (s.route) sources.route = { type: "geojson", data: fc([{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: s.route.line } }, pt(...s.route.line.at(-1)!, { label: s.route.label })]) };
  if (s.own.length) sources.own = { type: "geojson", data: fc(s.own.map((w) => pt(w.lon, w.lat, { name: w.name }))) };
  if (s.pin) sources.pin = { type: "geojson", data: fc([pt(s.pin.at[0], s.pin.at[1], { name: s.pin.name })]) };
  if (s.others.length) sources.others = { type: "geojson", data: fc(s.others.map(([x, y]) => pt(x, y, {}))) };
  if (s.fire?.drawn) sources.area = { type: "geojson", data: fc([poly([[...s.fire.shape, s.fire.shape[0]]])]) };
  if (s.ahead.length) sources.ahead = { type: "geojson", data: fc(s.ahead.map((a, i) => pt(a.at[0], a.at[1], { n: String(i + 1), name: a.name, k: a.state ?? "" }))) };
  if (s.draft.length || s.lasso) sources.draft = { type: "geojson", data: s.draft.length ? draftShape(s.draft) : fc([]) };
  if (s.wet) sources.wet = { type: "geojson", data: fc([...s.wet.hoods.map((h) => poly(h.rings, { k: "hood", whole: h.whole })), ...s.wet.areas.map((r) => poly([[...r, r[0]]], { k: "area" })), ...s.wet.spots.map((p) => pt(...p, { k: "spot" }))]) };
  if (s.shock?.at) sources.shock = { type: "geojson", data: fc([...s.shock.rings.map((c): GeoJSON.Feature => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: c } })), pt(...s.shock.at, { label: s.shock.label })]) };
  if (s.shock) {
    const { reports, roads } = s.shock, own = (r: Report) => r.id === `p-${Math.round(r.at[0] * 1e5)}-${Math.round(r.at[1] * 1e5)}`, here = (r: Report) => s.ahead.some((x) => x.at[0] === r.at[0] && x.at[1] === r.at[1]);  // listede numarası olan yer ayrıca işaretlenmez
    sources.fine = { type: "geojson", data: fc(reports.filter((r) => r.kind === "ok").map((r) => pt(...r.at, {}))) };
    sources.marks = { type: "geojson", cluster: true, clusterRadius: 58, clusterMaxZoom: 14, clusterProperties: Object.fromEntries(MARK_KEYS.map((k) => [`c_${k}`, ["+", ["case", ["==", ["get", "k"], k], 1, 0]]])),
      data: fc([...reports.filter((r) => r.kind !== "ok" && !r.ring && !(here(r) && r.id.startsWith("p-")) && !(r.kind === "flooded" && own(r))).map((r) => pt(...r.at, { k: r.kind, label: KIND_SHORT[r.kind] ?? "" })),
        ...roads.map((r) => pt(...r.at, { k: "road", label: `Kapalı: ${r.name ?? "adsız yol"}` }))]) };
  }
  if (s.areas.length) sources.areas = { type: "geojson", data: fc(s.areas.map((a) => pt(a.lon, a.lat, { name: a.name, mark: a.mark ?? (a.own != null ? "own" : "") }))) };
  if (s.holes) sources.holes = { type: "geojson", data: fc(READY.boreholes.map(([x, y, k]) => pt(x, y, { k }))) };
  if (closed.length && !desk) sources.closed = { type: "geojson", data: fc(closed.map((r) => pt(r.at[0], r.at[1], { name: r.name ?? "adsız yol" }))) };
  if (wind) sources.wind = { type: "geojson", data: windShapes(wind) };
  for (const f of FACILITIES) if (s.facilities.has(f.key)) sources[`p-${f.key}`] = { type: "geojson", data: fc((s.info.facilities[f.key] ?? []).map(([n, x, y, a]) => pt(x, y, { name: `${n ?? f.label}${a && f.key !== "heli" ? " (yeri yaklaşık)" : ""}`, ...(a && { approx: 1 }) }))) };
  if (s.fire && !s.fire.drawn) sources.ign = { type: "geojson", data: fc([pt(s.fire.point[0], s.fire.point[1], {})]) };
  // yazılar ayrı kaynakta: yazı tipi geç gelirse rüzgâr yönü, kapalı yol ve tesis işaretleri beklemez
  for (const k of Object.keys(sources)) if (k === "wind" || k === "closed" || k === "ahead" || k === "pin" || k === "route" || k === "own" || k === "exits" || k === "shock" || k === "areas" || k.startsWith("p-")) sources[`${k}-text`] = sources[k];
  return { version: 8, glyphs: `${location.origin}/pilot/yazi/{fontstack}/{range}.pbf`, sources, layers,
    ...(s.relief && { terrain: { source: "relief", exaggeration: 1 }, sky: s.theme === "light" ? { "sky-color": "#a9cbe4", "horizon-color": "#e6eef2", "fog-color": "#e6eef2", "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.9 } : { "sky-color": "#0d1a24", "horizon-color": "#22303a", "fog-color": "#22303a", "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.9 } }) };
}
