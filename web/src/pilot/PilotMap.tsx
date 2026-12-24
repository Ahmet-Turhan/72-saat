import { Map as MlMap, NavigationControl, ScaleControl, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import type { LonLat } from "./data";
import { nearestOnLine } from "./geo";
import { buildStyle, registerLand, type MapState } from "./style";

setWorkerUrl(workerUrl);
registerLand();
export const MUGLA: [LonLat, LonLat] = [[27.2, 36.28], [29.78, 37.6]];

/** Haritaya dokunulan yer: yol ve su katmanı yüklü mü (`loaded`; değilse "yol yok" denemez), su mu, yakınında yol var mı (varsa yolun üstündeki nokta ve bilinen adı). */
export interface Pick { at: LonLat; zoom: number; loaded: boolean; water: boolean; road: { at: LonLat; name: string | null } | null }
const lines = (g: GeoJSON.Geometry): LonLat[][] => (g.type === "LineString" ? [g.coordinates as LonLat[]] : g.type === "MultiLineString" ? (g.coordinates as LonLat[][]) : []);
function readPick(m: MlMap, at: LonLat, { x, y }: { x: number; y: number }): Pick {
  const seen = (box: [[number, number], [number, number]], ids: string[]) => m.queryRenderedFeatures(box, { layers: ids.filter((l) => m.getLayer(l)) });
  const best = (gs: GeoJSON.Geometry[], p: LonLat) => gs.flatMap(lines).map((l) => nearestOnLine(l, p)).sort((a, b) => a.km - b.km)[0];
  const hit = best(seen([[x - 14, y - 14], [x + 14, y + 14]], ["main", "minor", "track"]).map((f) => f.geometry), at);
  let name: string | null = null;
  if (hit) {  // yol adı ayrı katmanda: aynı yerden geçen (30 m) adlı çizgi aranır
    const named = m.querySourceFeatures("omt", { sourceLayer: "transportation_name" })
      .map((f) => ({ f, km: best([f.geometry], hit.at)?.km ?? Infinity })).filter((n) => n.km < 0.03).sort((a, b) => a.km - b.km)[0]?.f.properties;
    name = [named?.ref, named?.name].filter(Boolean).join(" ") || null;
  }
  return { at, zoom: m.getZoom(), loaded: m.isSourceLoaded("omt") && m.querySourceFeatures("omt", { sourceLayer: "transportation" }).length > 0, water: seen([[x, y], [x, y]], ["water"]).length > 0, road: hit ? { at: hit.at, name } : null };
}

interface Props extends MapState { onPick: (p: Pick) => void; onReady: (m: MlMap | null) => void }

export default function PilotMap(p: Props) {
  const box = useRef<HTMLDivElement>(null), map = useRef<MlMap | null>(null);
  const pick = useRef(p.onPick);
  pick.current = p.onPick;

  useEffect(() => {
    if (!box.current) return;
    const m = new MlMap({
      container: box.current, style: buildStyle(p), bounds: MUGLA, minZoom: 6, maxPitch: 0,
      attributionControl: { compact: true }, canvasContextAttributes: { preserveDrawingBuffer: true },  // çıktıya harita görüntüsü için
    });
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new ScaleControl({ unit: "metric" }), "bottom-right");
    m.on("click", (e) => pick.current(readPick(m, [e.lngLat.lng, e.lngLat.lat], e.point)));
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(box.current);
    map.current = m;
    p.onReady(m);
    return () => { ro.disconnect(); p.onReady(null); m.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    map.current?.setStyle(buildStyle(p), { diff: true });
    if (box.current) box.current.dataset.theme = p.theme;  // çıktı alınırken açık temanın uygulandığı buradan anlaşılır
  }, [p.theme, p.info, p.sat, p.showLand, p.shade, p.facilities, p.fire, p.others, p.draft]); // eslint-disable-line react-hooks/exhaustive-deps

  // sınıf adı sabit kalmalı: harita kütüphanesi kendi sınıfını bu öğeye ekler
  return <div ref={box} className="pmap" role="application" aria-label="Muğla haritası" />;
}
