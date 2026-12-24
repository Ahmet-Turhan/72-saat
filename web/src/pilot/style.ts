// Harita stili tek işlevde kurulur; durum değişince MapLibre yalnız farkı uygular.
import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import type { ExampleFire, FacilityKey, LonLat, MapInfo, TimeMode } from "./data";
import { FACILITIES } from "./data";

export type Theme = "light" | "dark";
export const LAND = ["Orman", "Makilik", "Otlak", "Tarım", "Yerleşim", "Çıplak arazi"];
interface Colors { land: string[]; bg: string; water: string; road: string; casing: string; main: string; track: string; ink: string; halo: string; bound: string; shadow: string; light: string; fire: string[]; point: string }
export const COLORS: Record<Theme, Colors> = {
  light: { land: ["#8fb981", "#c3cc92", "#e2e6c6", "#f3e2ae", "#d3c4c4", "#e7e0d6"], bg: "#eceee6", water: "#9fc9e2", road: "#ffffff", casing: "#8f8a84", main: "#ffd27a",
    track: "#7a5a38", ink: "#1b2126", halo: "#ffffff", bound: "#4b5560", shadow: "#4c5645", light: "#ffffff", fire: ["#7a0c12", "#c22a1c", "#e35d22", "#f08c2e", "#f6b95a"], point: "#14507f" },
  dark: { land: ["#24452f", "#434a2b", "#383c2c", "#574a28", "#544d55", "#403d3a"], bg: "#1c2220", water: "#17354b", road: "#8d9399", casing: "#111416", main: "#d3a04a",
    track: "#b08b5e", ink: "#f0f2f4", halo: "#121517", bound: "#aab3bb", shadow: "#000000", light: "#6d7a70", fire: ["#ffe2c2", "#ffb873", "#ff8a3d", "#e85a22", "#a83a1a"], point: "#8cc7f5" },
};

/** arazi.png sınıf numarası taşır; tema renkleriyle boyanır (0 ve su saydam). */
export async function paintLand(theme: Theme): Promise<string> {
  const img = new Image();
  img.src = "/pilot/arazi.png";
  await img.decode();
  const cv = document.createElement("canvas");
  cv.width = img.width; cv.height = img.height;
  const cx = cv.getContext("2d", { willReadFrequently: true })!;
  cx.drawImage(img, 0, 0);
  const d = cx.getImageData(0, 0, cv.width, cv.height), rgb = COLORS[theme].land.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  for (let i = 0; i < d.data.length; i += 4) {
    const c = rgb[d.data[i] - 1];
    if (c) { d.data[i] = c[0]; d.data[i + 1] = c[1]; d.data[i + 2] = c[2]; d.data[i + 3] = 255; } else d.data[i + 3] = 0;
  }
  cx.putImageData(d, 0, 0);
  return URL.createObjectURL(await new Promise<Blob>((ok) => cv.toBlob((b) => ok(b!), "image/png")));
}

export interface MapState {
  theme: Theme; info: MapInfo; land: string; sat: boolean; showLand: boolean; shade: boolean; facilities: Set<FacilityKey>;
  fire: ExampleFire | null; step: number; mode: TimeMode; point: LonLat | null;
}
const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const poly = (rings: LonLat[][], properties: object = {}): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "MultiPolygon", coordinates: rings.map((r) => [r]) } });
const pt = (x: number, y: number, properties: object): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: [x, y] } });
/** Yönü (derece) ve uzaklığı (km) verilen nokta. */
const away = ([x, y]: LonLat, deg: number, km: number): LonLat => {
  const r = (deg * Math.PI) / 180;
  return [x + (Math.sin(r) * km) / (111.32 * Math.cos((y * Math.PI) / 180)), y + (Math.cos(r) * km) / 111.32];
};
export const RINGS_KM = [1, 3, 5];
/** Hesap değil, geometri: rüzgârın ittiği yön (±45°) ve mesafe halkaları. */
function windShapes(f: ExampleFire): GeoJSON.FeatureCollection {
  const arc = (a: number, b: number, km: number) => Array.from({ length: 49 }, (_, i) => away(f.ignition, a + ((b - a) * i) / 48, km));
  const to = f.wind.to_deg, line = (c: LonLat[], properties: object): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "LineString", coordinates: c } });
  const tip = away(f.ignition, to, 4);
  return fc([poly([[f.ignition, ...arc(to - 45, to + 45, RINGS_KM[2]), f.ignition]], { k: "cone" }),
    ...RINGS_KM.map((km) => line(arc(0, 360, km), { k: "ring", label: `${km} km` })),
    line([f.ignition, tip], { k: "arrow" }), line([away(tip, to + 150, 0.45), tip, away(tip, to - 150, 0.45)], { k: "arrow" })]);
}
/** Olay açılınca haritanın sığdıracağı kutu: rüzgâr yönünde 5 km, diğer yönlerde 1,5 km. */
export function fireBounds(f: ExampleFire): [LonLat, LonLat] {
  const p = [0, 90, 180, 270].map((d) => away(f.ignition, d, 1.5)).concat([-45, 0, 45].map((d) => away(f.ignition, f.wind.to_deg + d, RINGS_KM[2])));
  const x = p.map((q) => q[0]), y = p.map((q) => q[1]);
  return [[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]];
}
export const ORDER_NAMES = ["önce", "sonra", "daha sonra"];

export function buildStyle(s: MapState): StyleSpecification {
  const c = COLORS[s.theme], [x0, y0, x1, y1] = s.info.bbox, light = !s.sat;
  const ink = s.sat ? "#ffffff" : c.ink, halo = s.sat ? "#101416" : c.halo;
  // sıra gösteriminde saatli sınırlar yerine üç kuşak kalır (3, 12, 24 saatlik örnek sınırlar)
  const order = s.mode === "order", wind = s.mode === "distance" ? s.fire : null;
  const steps = !s.fire || wind ? [] : order ? [1, 3, 4].map((i, k) => ({ ...s.fire!.steps[i], label: ORDER_NAMES[k], color: c.fire[i] }))
    : s.fire.steps.slice(0, s.step + 1).map((q, i) => ({ ...q, label: `${q.h} saat`, color: c.fire[i] }));
  const layers: LayerSpecification[] = [{ id: "bg", type: "background", paint: { "background-color": c.bg } }];
  const add = (...l: LayerSpecification[]) => layers.push(...l);
  if (s.sat) add({ id: "sat", type: "raster", source: "sat" });
  else {
    add({ id: "omt-wood", type: "fill", source: "omt", "source-layer": "landcover", filter: ["==", ["get", "class"], "wood"], paint: { "fill-color": c.land[0] } },
      { id: "omt-farm", type: "fill", source: "omt", "source-layer": "landcover", filter: ["==", ["get", "class"], "farmland"], paint: { "fill-color": c.land[3] } });
    if (s.showLand) add({ id: "land", type: "raster", source: "land", paint: { "raster-opacity": 1, "raster-fade-duration": 0 } });
  }
  if (s.shade) add({ id: "shade", type: "hillshade", source: "dem", paint: { "hillshade-exaggeration": s.sat ? 0.25 : 0.45, "hillshade-shadow-color": c.shadow, "hillshade-highlight-color": c.light, "hillshade-accent-color": c.shadow } });
  if (light) add({ id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": c.water } },
    { id: "river", type: "line", source: "omt", "source-layer": "waterway", minzoom: 10, paint: { "line-color": c.water, "line-width": 1.2 } });
  const road = (cls: string[]) => ["all", ["in", ["get", "class"], ["literal", cls]], ["!=", ["get", "brunnel"], "tunnel"]] as never;
  const w = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 9, a, 15, b] as never;
  add(
    { id: "track", type: "line", source: "omt", "source-layer": "transportation", minzoom: 11.5, filter: road(["track"]), paint: { "line-color": s.sat ? "#f2d9b5" : c.track, "line-width": w(0.6, 1.6), "line-dasharray": [3, 2] } },
    { id: "minor-c", type: "line", source: "omt", "source-layer": "transportation", minzoom: 12, filter: road(["minor", "service", "tertiary"]), paint: { "line-color": c.casing, "line-width": w(1, 4.6) } },
    { id: "minor", type: "line", source: "omt", "source-layer": "transportation", minzoom: 10.5, filter: road(["minor", "service", "tertiary"]), paint: { "line-color": c.road, "line-width": w(0.6, 3.2) } },
    { id: "main-c", type: "line", source: "omt", "source-layer": "transportation", filter: road(["motorway", "trunk", "primary", "secondary"]), layout: { "line-cap": "round" }, paint: { "line-color": c.casing, "line-width": w(2.4, 9) } },
    { id: "main", type: "line", source: "omt", "source-layer": "transportation", filter: road(["motorway", "trunk", "primary", "secondary"]), layout: { "line-cap": "round" }, paint: { "line-color": c.main, "line-width": w(1.4, 6.5) } },
    { id: "district", type: "line", source: "omt", "source-layer": "boundary", filter: ["all", ["<=", ["get", "admin_level"], 6], ["!=", ["get", "maritime"], 1]] as never, paint: { "line-color": c.bound, "line-width": 1.6, "line-dasharray": [4, 2] } },
    { id: "hood", type: "line", source: "hoods", minzoom: 11, paint: { "line-color": s.sat ? "#ffffff" : c.bound, "line-width": 1, "line-opacity": 0.6, "line-dasharray": [2, 2] } },
  );
  if (wind) add(
    { id: "w-cone", type: "fill", source: "wind", filter: ["==", ["get", "k"], "cone"], paint: { "fill-color": c.fire[2], "fill-opacity": 0.22 } },
    { id: "w-ring", type: "line", source: "wind", filter: ["==", ["get", "k"], "ring"], paint: { "line-color": ink, "line-width": 1.4, "line-dasharray": [3, 3] } },
    { id: "w-arrow", type: "line", source: "wind", filter: ["==", ["get", "k"], "arrow"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": c.fire[1], "line-width": 4 } },
    { id: "w-label", type: "symbol", source: "wind", filter: ["==", ["get", "k"], "ring"], layout: { "symbol-placement": "line", "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 13, "symbol-spacing": 400 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } });
  steps.slice().reverse().forEach((q) => {
    add({ id: `f-${q.h}`, type: "fill", source: `o-${q.h}`, paint: { "fill-color": q.color, "fill-opacity": 0.2 } });
    if (!order) add({ id: `fo-${q.h}`, type: "line", source: `o-${q.h}`, paint: { "line-color": q.color, "line-width": 1.4, "line-dasharray": [2, 2] } });
    add({ id: `fm-${q.h}`, type: "line", source: order ? `o-${q.h}` : `m-${q.h}`, paint: { "line-color": q.color, "line-width": 2.6 } },
      { id: `fl-${q.h}`, type: "symbol", source: order ? `o-${q.h}` : `m-${q.h}`, layout: { "symbol-placement": "line", "text-field": q.label, "text-font": ["Noto Sans Bold"], "text-size": 13, "text-max-angle": 80, "symbol-spacing": 260 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } });
  });
  for (const f of FACILITIES) if (s.facilities.has(f.key)) add(
    { id: `p-${f.key}`, type: "circle", source: `p-${f.key}`, paint: { "circle-radius": 9, "circle-color": c.point, "circle-stroke-color": c.halo, "circle-stroke-width": 1.5 } },
    { id: `pl-${f.key}`, type: "symbol", source: `p-${f.key}`, layout: { "text-field": f.letter, "text-font": ["Noto Sans Bold"], "text-size": 11, "text-allow-overlap": true }, paint: { "text-color": c.halo } });
  const label = (id: string, kinds: string[], minzoom: number, size: number, bold: boolean): LayerSpecification => ({
    id, type: "symbol", source: "places", minzoom, filter: ["in", ["get", "kind"], ["literal", kinds]] as never,
    layout: { "text-field": ["get", "name"], "text-font": [bold ? "Noto Sans Bold" : "Noto Sans Regular"], "text-size": size, "text-padding": 4, "text-variable-anchor": ["center", "top", "bottom"] },
    paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.8 },
  });
  add(
    { id: "sea", type: "symbol", source: "omt", "source-layer": "water_name", layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Italic"], "text-size": 12 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.2 } },
    { id: "town-far", type: "symbol", source: "omt", "source-layer": "place", filter: ["in", ["get", "class"], ["literal", ["city", "town"]]] as never, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 16 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } },
    label("l-suburb", ["suburb", "hamlet"], 12.6, 12, false), label("l-hood", ["neighbourhood"], 11.8, 13, false), label("l-village", ["village"], 10, 14, true));
  if (s.point) add({ id: "ign-ring", type: "circle", source: "ign", paint: { "circle-radius": 15, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": c.fire[1], "circle-stroke-width": 3 } },
    { id: "ign", type: "circle", source: "ign", paint: { "circle-radius": 7, "circle-color": c.fire[1], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });

  const sources: StyleSpecification["sources"] = {
    omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    dem: { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], encoding: "terrarium", tileSize: 256, maxzoom: 14, attribution: "Yükseklik: Mapzen/AWS Terrain Tiles" },
    places: { type: "geojson", data: fc(s.info.places.map(([name, kind, x, y]) => pt(x, y, { name, kind }))) },
    hoods: { type: "geojson", data: fc(s.info.boundaries.map((b) => poly(b.rings, { name: b.name }))), attribution: "Arazi örtüsü: © ESA WorldCover 2021 (Copernicus Sentinel)" },
  };
  if (s.sat) sources.sat = { type: "raster", tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"], tileSize: 256, maxzoom: 15, attribution: "Uydu: Sentinel-2 cloudless 2024, EOX (CC BY-NC-SA 4.0)" };
  if (s.land) sources.land = { type: "image", url: s.land, coordinates: [[x0, y1], [x1, y1], [x1, y0], [x0, y0]] };
  if (wind) sources.wind = { type: "geojson", data: windShapes(wind) };
  for (const q of steps) { sources[`m-${q.h}`] = { type: "geojson", data: fc([poly(q.mid)]) }; sources[`o-${q.h}`] = { type: "geojson", data: fc([poly(q.outer)]) }; }
  for (const f of FACILITIES) if (s.facilities.has(f.key)) sources[`p-${f.key}`] = { type: "geojson", data: fc(s.info.facilities[f.key].map(([n, x, y]) => pt(x, y, { name: n ?? f.label }))) };
  if (s.point) sources.ign = { type: "geojson", data: fc([pt(s.point[0], s.point[1], {})]) };
  return { version: 8, glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf", sources, layers: layers.filter((l) => l.id !== "land" || s.land) };
}
