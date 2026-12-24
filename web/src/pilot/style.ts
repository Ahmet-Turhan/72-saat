// Harita stili tek işlevde kurulur; durum değişince MapLibre yalnız farkı uygular.
import { addProtocol, type LayerSpecification, type StyleSpecification } from "maplibre-gl";
import { FACILITIES, hasDir, type FacilityKey, type LonLat, type MapInfo, type Road, type Wind } from "./data";
import { away, center, ringAt, windArea } from "./geo";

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
    const [, theme, path] = /^arazi:\/\/(light|dark)\/(.+)$/.exec(url)!;
    const cv = new OffscreenCanvas(256, 256), cx = cv.getContext("2d", { willReadFrequently: true })!;
    try {
      const r = await fetch(`/pilot/arazi/${path}.png`, { signal: abort.signal });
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
  theme: Theme; info: MapInfo; sat: boolean; showLand: boolean; shade: boolean; facilities: Set<FacilityKey>;
  fire: { point: LonLat; shape: LonLat[]; drawn: boolean; wind: Wind | null; roads: Road[] } | null; others: LonLat[]; draft: LonLat[];
}
type Fire = NonNullable<MapState["fire"]>;
const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const poly = (rings: LonLat[][], properties: object = {}): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "MultiPolygon", coordinates: rings.map((r) => [r]) } });
const pt = (x: number, y: number, properties: object): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: [x, y] } });
export const RINGS_KM = [1, 3, 5];
/** Hesap değil, geometri: mesafe halkaları ve rüzgârın yönü belliyse ittiği yön (±45°). */
function windShapes({ shape, wind }: Fire): GeoJSON.FeatureCollection {
  const line = (c: LonLat[], properties: object): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "LineString", coordinates: c } });
  const out = RINGS_KM.map((km) => line(ringAt(shape, km), { k: "ring", label: `${km} km` }));
  if (hasDir(wind)) {
    const to = wind.from_deg + 180, from = center(shape), tip = away(from, to, 4);
    out.unshift(poly([windArea(shape, to, RINGS_KM[2])], { k: "cone" }));
    out.push(line([from, tip], { k: "arrow" }), line([away(tip, to + 150, 0.45), tip, away(tip, to - 150, 0.45)], { k: "arrow" }));
  }
  return fc(out);
}
/** Olay açılınca haritanın sığdıracağı kutu: rüzgâr yönünde 5 km, diğer yönlerde 1,5 km; yön yoksa her yönde 3 km. */
export function fireBounds({ shape, wind }: Pick<Fire, "shape" | "wind">): [LonLat, LonLat] {
  const p = ringAt(shape, hasDir(wind) ? 1.5 : 3).concat(hasDir(wind) ? windArea(shape, wind.from_deg + 180, RINGS_KM[2]) : []);
  const x = p.map((q) => q[0]), y = p.map((q) => q[1]);
  return [[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]];
}

export function buildStyle(s: MapState): StyleSpecification {
  const c = COLORS[s.theme], light = !s.sat;
  const ink = s.sat ? "#ffffff" : c.ink, halo = s.sat ? "#101416" : c.halo;
  const wind = s.fire;
  const layers: LayerSpecification[] = [{ id: "bg", type: "background", paint: { "background-color": c.bg } }];
  const add = (...l: LayerSpecification[]) => layers.push(...l);
  if (s.sat) add({ id: "sat", type: "raster", source: "sat" });
  else {
    add({ id: "omt-wood", type: "fill", source: "omt", "source-layer": "landcover", filter: ["==", ["get", "class"], "wood"], paint: { "fill-color": c.land[0] } },
      { id: "omt-farm", type: "fill", source: "omt", "source-layer": "landcover", filter: ["==", ["get", "class"], "farmland"], paint: { "fill-color": c.land[3] } });
    if (s.showLand) add({ id: "land", type: "raster", source: "land", paint: { "raster-opacity": 1, "raster-fade-duration": 0 } });
  }
  if (s.shade) add({ id: "shade", type: "hillshade", source: "dem", paint: { "hillshade-exaggeration": s.sat ? 0.25 : 0.45, "hillshade-shadow-color": c.shadow, "hillshade-highlight-color": c.light, "hillshade-accent-color": c.shadow } });
  // uyduda saydam durur: işaretlenen yerin su olup olmadığı bu katmandan sorulur
  add({ id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": c.water, "fill-opacity": light ? 1 : 0 } });
  if (light) add({ id: "river", type: "line", source: "omt", "source-layer": "waterway", minzoom: 10, paint: { "line-color": c.water, "line-width": 1.2 } });
  const road = (cls: string[]) => ["all", ["in", ["get", "class"], ["literal", cls]], ["!=", ["get", "brunnel"], "tunnel"]] as never;
  const w = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 9, a, 15, b] as never;
  add(
    { id: "track", type: "line", source: "omt", "source-layer": "transportation", minzoom: 11.5, filter: road(["track"]), paint: { "line-color": s.sat ? "#f2d9b5" : c.track, "line-width": w(0.6, 1.6), "line-dasharray": [3, 2] } },
    { id: "minor-c", type: "line", source: "omt", "source-layer": "transportation", minzoom: 12, filter: road(["minor", "service", "tertiary"]), paint: { "line-color": c.casing, "line-width": w(1, 4.6) } },
    { id: "minor", type: "line", source: "omt", "source-layer": "transportation", minzoom: 10.5, filter: road(["minor", "service", "tertiary"]), paint: { "line-color": c.road, "line-width": w(0.6, 3.2) } },
    { id: "main-c", type: "line", source: "omt", "source-layer": "transportation", filter: road(["motorway", "trunk", "primary", "secondary"]), layout: { "line-cap": "round" }, paint: { "line-color": c.casing, "line-width": w(2.4, 9) } },
    { id: "main", type: "line", source: "omt", "source-layer": "transportation", filter: road(["motorway", "trunk", "primary", "secondary"]), layout: { "line-cap": "round" }, paint: { "line-color": c.main, "line-width": w(1.4, 6.5) } },
    { id: "district", type: "line", source: "districts", paint: { "line-color": s.sat ? "#ffffff" : c.bound, "line-width": 1.6, "line-dasharray": [4, 2] } },
    { id: "province", type: "line", source: "province", paint: { "line-color": s.sat ? "#ffffff" : c.ink, "line-width": 2.4 } },
    { id: "hood", type: "line", source: "hoods", minzoom: 11, paint: { "line-color": s.sat ? "#ffffff" : c.bound, "line-width": 1, "line-opacity": 0.6, "line-dasharray": [2, 2] } },
  );
  if (wind) add(
    { id: "w-cone", type: "fill", source: "wind", filter: ["==", ["get", "k"], "cone"], paint: { "fill-color": c.fire[2], "fill-opacity": 0.22 } },
    { id: "w-ring", type: "line", source: "wind", filter: ["==", ["get", "k"], "ring"], paint: { "line-color": ink, "line-width": 1.4, "line-dasharray": [3, 3] } },
    { id: "w-arrow", type: "line", source: "wind", filter: ["==", ["get", "k"], "arrow"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": c.fire[1], "line-width": 4 } },
    { id: "w-label", type: "symbol", source: "wind-text", filter: ["==", ["get", "k"], "ring"], layout: { "symbol-placement": "line", "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 13, "symbol-spacing": 400 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } });
  for (const f of FACILITIES) if (s.facilities.has(f.key)) add(
    { id: `p-${f.key}`, type: "circle", source: `p-${f.key}`, paint: { "circle-radius": 9, "circle-color": c.point, "circle-stroke-color": c.halo, "circle-stroke-width": 1.5 } },
    { id: `pl-${f.key}`, type: "symbol", source: `p-${f.key}-text`, layout: { "text-field": f.letter, "text-font": ["Noto Sans Bold"], "text-size": 11, "text-allow-overlap": true }, paint: { "text-color": c.halo } });
  const label = (id: string, kinds: string[], minzoom: number, size: number, bold: boolean): LayerSpecification => ({
    id, type: "symbol", source: "places", minzoom, filter: ["in", ["get", "kind"], ["literal", kinds]] as never,
    layout: { "text-field": ["get", "name"], "text-font": [bold ? "Noto Sans Bold" : "Noto Sans Regular"], "text-size": size, "text-padding": 4, "text-variable-anchor": ["center", "top", "bottom"] },
    paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.8 },
  });
  add(
    { id: "sea", type: "symbol", source: "omt", "source-layer": "water_name", layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Italic"], "text-size": 12 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 1.2 } },
    { id: "town-far", type: "symbol", source: "omt", "source-layer": "place", filter: ["in", ["get", "class"], ["literal", ["city", "town"]]] as never, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 16 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } },
    label("l-suburb", ["suburb", "hamlet"], 12.6, 12, false), label("l-hood", ["neighbourhood"], 11.8, 13, false), label("l-village", ["village"], 10, 14, true));
  add({ id: "road-name", type: "symbol", source: "omt", "source-layer": "transportation_name", minzoom: 11, filter: ["has", "ref"], layout: { "symbol-placement": "line", "text-field": ["get", "ref"], "text-font": ["Noto Sans Bold"], "text-size": 11, "symbol-spacing": 350 }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } });
  if (s.fire?.drawn) add({ id: "area", type: "fill", source: "area", paint: { "fill-color": c.fire[1], "fill-opacity": 0.35 } }, { id: "area-line", type: "line", source: "area", paint: { "line-color": c.fire[1], "line-width": 3 } });
  if (s.draft.length) add({ id: "draft-line", type: "line", source: "draft", paint: { "line-color": c.fire[1], "line-width": 3, "line-dasharray": [2, 1.5] } },
    { id: "draft-pt", type: "circle", source: "draft", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": c.fire[1], "circle-stroke-width": 3 } });
  if (s.fire?.roads.length) add({ id: "closed", type: "circle", source: "closed", paint: { "circle-radius": 12, "circle-color": "#b3261e", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } },
    { id: "closed-x", type: "symbol", source: "closed-text", layout: { "text-field": "X", "text-font": ["Noto Sans Bold"], "text-size": 14, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#ffffff" } },
    { id: "closed-name", type: "symbol", source: "closed-text", layout: { "text-field": ["concat", "Kapalı: ", ["get", "name"]], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, 1.7] }, paint: { "text-color": ink, "text-halo-color": halo, "text-halo-width": 2 } });
  if (s.others.length) add({ id: "others", type: "circle", source: "others", paint: { "circle-radius": 7, "circle-color": c.halo, "circle-stroke-color": c.fire[1], "circle-stroke-width": 3 } });
  if (s.fire && !s.fire.drawn) add({ id: "ign-ring", type: "circle", source: "ign", paint: { "circle-radius": 15, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": c.fire[1], "circle-stroke-width": 3 } },
    { id: "ign", type: "circle", source: "ign", paint: { "circle-radius": 7, "circle-color": c.fire[1], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });

  const sources: StyleSpecification["sources"] = {
    omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    dem: { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], encoding: "terrarium", tileSize: 256, maxzoom: 14, attribution: "Yükseklik: Mapzen/AWS Terrain Tiles" },
    province: { type: "geojson", data: fc([poly(s.info.province)]) },
    districts: { type: "geojson", data: fc(s.info.districts.map((d) => poly(d.rings))) },
    places: { type: "geojson", data: fc(s.info.places.map(([name, kind, x, y]) => pt(x, y, { name, kind }))) },
    hoods: { type: "geojson", data: fc(s.info.boundaries.map((b) => poly(b.rings, { name: b.name }))), attribution: "Arazi örtüsü: © ESA WorldCover 2021 (Copernicus Sentinel)" },
  };
  if (s.sat) sources.sat = { type: "raster", tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"], tileSize: 256, maxzoom: 15, attribution: "Uydu: Sentinel-2 cloudless 2024, EOX (CC BY-NC-SA 4.0)" };
  if (s.showLand && !s.sat) sources.land = { type: "raster", tiles: [`arazi://${s.theme}/{z}/{x}/{y}`], tileSize: 256, minzoom: 8, maxzoom: 12 };
  if (s.others.length) sources.others = { type: "geojson", data: fc(s.others.map(([x, y]) => pt(x, y, {}))) };
  if (s.fire?.drawn) sources.area = { type: "geojson", data: fc([poly([[...s.fire.shape, s.fire.shape[0]]])]) };
  if (s.draft.length) sources.draft = { type: "geojson", data: fc([...(s.draft.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: s.draft.length > 2 ? [...s.draft, s.draft[0]] : s.draft } } as GeoJSON.Feature] : []), ...s.draft.map(([x, y]) => pt(x, y, {}))]) };
  if (s.fire?.roads.length) sources.closed = { type: "geojson", data: fc(s.fire.roads.map((r) => pt(r.at[0], r.at[1], { name: r.name ?? "adsız yol" }))) };
  if (wind) sources.wind = { type: "geojson", data: windShapes(wind) };
  for (const f of FACILITIES) if (s.facilities.has(f.key)) sources[`p-${f.key}`] = { type: "geojson", data: fc(s.info.facilities[f.key].map(([n, x, y]) => pt(x, y, { name: n ?? f.label }))) };
  if (s.fire && !s.fire.drawn) sources.ign = { type: "geojson", data: fc([pt(s.fire.point[0], s.fire.point[1], {})]) };
  // yazılar ayrı kaynakta: yazı tipi internetten geç gelirse rüzgâr yönü, kapalı yol ve tesis işaretleri beklemez
  for (const k of Object.keys(sources)) if (k === "wind" || k === "closed" || k.startsWith("p-")) sources[`${k}-text`] = sources[k];
  return { version: 8, glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf", sources, layers };
}
