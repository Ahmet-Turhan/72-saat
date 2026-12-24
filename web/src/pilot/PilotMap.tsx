import { Map as MlMap, NavigationControl, ScaleControl, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import type { LonLat } from "./data";
import { buildStyle, registerLand, type MapState } from "./style";

setWorkerUrl(workerUrl);
registerLand();
export const MUGLA: [LonLat, LonLat] = [[27.2, 36.28], [29.78, 37.6]];

interface Props extends MapState { onPick: (p: LonLat, zoom: number, water: boolean) => void; onReady: (m: MlMap | null) => void }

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
    m.on("click", (e) => pick.current([e.lngLat.lng, e.lngLat.lat], m.getZoom(), !!m.getLayer("water") && m.queryRenderedFeatures(e.point, { layers: ["water"] }).length > 0));
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(box.current);
    map.current = m;
    p.onReady(m);
    return () => { ro.disconnect(); p.onReady(null); m.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    map.current?.setStyle(buildStyle(p), { diff: true });
    if (box.current) box.current.dataset.theme = p.theme;  // çıktı alınırken açık temanın uygulandığı buradan anlaşılır
  }, [p.theme, p.info, p.sat, p.showLand, p.shade, p.facilities, p.fire, p.others]); // eslint-disable-line react-hooks/exhaustive-deps

  // sınıf adı sabit kalmalı: harita kütüphanesi kendi sınıfını bu öğeye ekler
  return <div ref={box} className="pmap" role="application" aria-label="Muğla haritası" />;
}
