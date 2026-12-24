import { Map as MlMap, NavigationControl, ScaleControl, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { LonLat } from "./data";
import { buildStyle, paintLand, type MapState } from "./style";

setWorkerUrl(workerUrl);
export const START = { center: [29.115, 36.592] as LonLat, zoom: 11.7 };

interface Props extends Omit<MapState, "land"> { onPick: (p: LonLat) => void; onReady: (m: MlMap | null) => void }

export default function PilotMap(p: Props) {
  const box = useRef<HTMLDivElement>(null), map = useRef<MlMap | null>(null);
  const pick = useRef(p.onPick);
  pick.current = p.onPick;
  const [land, setLand] = useState({ url: "", theme: "" });

  useEffect(() => {
    let live = true, url = "";
    paintLand(p.theme).then((u) => { url = u; if (live) setLand({ url: u, theme: p.theme }); }).catch(() => undefined);  // arazi yüklenmezse altlık yine çalışır
    return () => { live = false; if (url) setTimeout(() => URL.revokeObjectURL(url), 2000); };
  }, [p.theme]);

  useEffect(() => {
    if (!box.current) return;
    const m = new MlMap({
      container: box.current, style: buildStyle({ ...p, land: "" }), ...START, minZoom: 7, maxPitch: 0,
      attributionControl: { compact: true }, canvasContextAttributes: { preserveDrawingBuffer: true },  // çıktıya harita görüntüsü için
    });
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new ScaleControl({ unit: "metric" }), "bottom-right");
    m.on("click", (e) => pick.current([e.lngLat.lng, e.lngLat.lat]));
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(box.current);
    map.current = m;
    p.onReady(m);
    return () => { ro.disconnect(); p.onReady(null); m.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    map.current?.setStyle(buildStyle({ ...p, land: land.url }), { diff: true });
    if (box.current) box.current.dataset.land = land.theme;  // çıktı alınırken arazi renginin hazır olduğu buradan anlaşılır
  }, [land, p.theme, p.info, p.sat, p.showLand, p.shade, p.facilities, p.fire, p.step, p.mode, p.point]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} className="pmap" role="application" aria-label="Fethiye haritası" />;
}
