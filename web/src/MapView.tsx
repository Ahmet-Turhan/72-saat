import { MapboxOverlay } from "@deck.gl/mapbox";
import { TripsLayer } from "@deck.gl/geo-layers";
import { LineLayer, PolygonLayer, ScatterplotLayer, SolidPolygonLayer, TextLayer } from "@deck.gl/layers";
import { Map as MlMap, NavigationControl, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { palette, ramp, withAlpha } from "./colors";
import type { AreaData, Building, Cell, DroneState, DroneTrack, PlanIndex, TeamState } from "./data";
import { valueAt } from "./data";
import { fmt, t as tr, type Lang } from "./i18n";

export type CellLayer = "priority" | "uncertainty" | "shaking" | "drone";

interface Props {
  data: AreaData; ix: PlanIndex; time: number; post: boolean; lang: Lang; layer: CellLayer;
  showBuildings: boolean; showRoutes: boolean; drones: DroneState[]; teams: TeamState[];
  selected: number | null; onSelect: (idx: number | null) => void;
  focusCells?: Set<number>; focusDrone?: number | null; focusTeam?: number | null;
}

const STYLE = "https://tiles.openfreemap.org/styles/dark";
setWorkerUrl(workerUrl);  // paketlenmiş worker (varsayılan göreli yol derlemede kayboluyor)

export function cellValue(c: Cell, layer: CellLayer, post: boolean, maxDrone: number): number {
  if (layer === "uncertainty") return c.uncertainty;
  if (layer === "shaking") return (c.mmi_max - 5) / 4;      // MMI 5 → 0, 9 → 1 (ön tahminle aynı ölçek)
  if (layer === "drone") return post ? c.drone_value / maxDrone : c.priority_pre;
  return valueAt(c, post);
}

export default function MapView(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const overlay = useRef<MapboxOverlay | null>(null);
  const [zoom, setZoom] = useState(12);
  const pal = palette();
  const maxDrone = useMemo(() => Math.max(1e-6, ...p.data.cells.map((c) => c.drone_value)), [p.data]);

  // harita bir kez kurulur; bölge değişince yalnızca sınırlara uçar
  useEffect(() => {
    if (!box.current) return;
    const m = new MlMap({ container: box.current, style: STYLE, bounds: p.data.meta.bbox, fitBoundsOptions: { padding: 32 }, attributionControl: { compact: true } });
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    const ov = new MapboxOverlay({ interleaved: false, layers: [] });
    m.addControl(ov);
    m.on("zoom", () => setZoom(m.getZoom()));
    map.current = m; overlay.current = ov;
    return () => { m.remove(); map.current = null; overlay.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { map.current?.fitBounds(p.data.meta.bbox, { padding: 32, duration: 0 }); }, [p.data.meta.bbox]);

  useEffect(() => {
    if (p.selected == null || !map.current) return;
    const c = p.data.cells[p.selected].c;
    map.current.easeTo({ center: c, zoom: Math.max(map.current.getZoom(), 14.5), duration: 400 });
  }, [p.selected, p.data.cells]);

  const layers = useMemo(() => {
    const { cells, buildings, timeline } = p.data;
    const focus = p.focusCells;
    const bldgOn = p.showBuildings && zoom >= 13;
    const out = [];
    out.push(new PolygonLayer<Cell>({
      id: "cells", data: cells, getPolygon: (c) => c.ring, pickable: true, stroked: true, filled: true,
      getFillColor: (c) => {
        const col = ramp(pal, cellValue(c, p.layer, p.post, maxDrone));
        // binalar görünürken hücre dolgusu geri çekilir (binalar okunsun)
        const k = (focus && !focus.has(c.idx) ? 0.25 : 1) * (bldgOn ? 0.3 : 1);
        return withAlpha(col, col[3] * k);
      },
      getLineColor: (c) => c.idx === p.selected ? pal.person
        : focus?.has(c.idx) ? withAlpha(pal.ink, 200)
        : p.ix.observedAt[c.idx] <= p.time ? withAlpha(pal.instrument, 150) : withAlpha(pal.rule, 120),
      getLineWidth: (c) => (c.idx === p.selected ? 3 : focus?.has(c.idx) ? 2 : 1), lineWidthUnits: "pixels",
      updateTriggers: { getFillColor: [p.layer, p.post, focus, bldgOn], getLineColor: [p.selected, p.time, focus, p.ix], getLineWidth: [p.selected, focus] },
    }));
    if (bldgOn) {
      out.push(new SolidPolygonLayer<Building>({
        id: "buildings", data: buildings, getPolygon: (b) => b.ring, pickable: false,
        getFillColor: (b) => !p.post ? withAlpha(pal.buildingPre, 150) : b.cls < 0 ? withAlpha(pal.noImage, 110) : pal.damage[b.cls],
        updateTriggers: { getFillColor: [p.post] },
      }));
    }
    if (p.showRoutes) {
      out.push(new TripsLayer<DroneTrack>({
        id: "flights", data: p.ix.tracks.filter((tk) => p.focusDrone == null || tk.drone === p.focusDrone),
        getPath: (d) => d.path.map((w) => w.p), getTimestamps: (d) => d.path.map((w) => w.t),
        getColor: pal.instrument, currentTime: p.time, trailLength: 0.6, widthMinPixels: 2, capRounded: true, jointRounded: true,
      }));
      const moving = p.teams.filter((s) => s.status === "moving" && s.trip && (p.focusTeam == null || s.id === p.focusTeam));
      out.push(new LineLayer<TeamState>({
        id: "team-legs", data: moving, getSourcePosition: (s) => s.pos, getTargetPosition: (s) => cells[s.trip!.cell].c,
        getColor: withAlpha(pal.person, 200), getWidth: 2, widthUnits: "pixels",
      }));
    }
    out.push(new ScatterplotLayer({
      id: "launches", data: timeline.launches, getPosition: (d) => d, getRadius: 9, radiusUnits: "pixels",
      stroked: true, filled: true, getFillColor: pal.paper, getLineColor: pal.ink, lineWidthMinPixels: 2,
    }));
    const units = [
      ...p.drones.filter((d) => d.status === "flying").map((d) => ({ pos: d.pos, kind: "d" as const, id: d.id })),
      ...p.teams.filter((s) => s.status !== "waiting").map((s) => ({ pos: s.pos, kind: "t" as const, id: s.id })),
    ];
    const isFocus = (u: { kind: "d" | "t"; id: number }) => (u.kind === "d" ? p.focusDrone === u.id : p.focusTeam === u.id);
    out.push(new ScatterplotLayer({
      id: "units", data: units, getPosition: (u) => u.pos, radiusUnits: "pixels",
      getRadius: (u) => (isFocus(u) ? 10 : 7), stroked: true, getLineColor: pal.paper, lineWidthMinPixels: 2,
      getFillColor: (u) => (u.kind === "d" ? pal.instrument : pal.person),
      updateTriggers: { getRadius: [p.focusDrone, p.focusTeam] },
    }));
    out.push(new TextLayer({
      id: "unit-labels", data: units, getPosition: (u) => u.pos, characterSet: "auto",
      getText: (u) => `${u.kind === "d" ? (p.lang === "tr" ? "İ" : "D") : (p.lang === "tr" ? "E" : "T")}${u.id + 1}`,
      getSize: 12, getColor: pal.ink, getPixelOffset: [0, -18], fontFamily: "Host Grotesk, sans-serif", fontWeight: 500,
      outlineWidth: 3, outlineColor: pal.paper, fontSettings: { sdf: true },
    }));
    return out;
  }, [p.data, p.ix, p.time, p.post, p.layer, p.showBuildings, p.showRoutes, p.drones, p.teams, p.selected, p.focusCells, p.focusDrone, p.focusTeam, p.lang, zoom, pal, maxDrone]);

  useEffect(() => {
    overlay.current?.setProps({
      layers,
      onClick: (info) => { if (info.layer?.id === "cells") p.onSelect(info.object ? (info.object as Cell).idx : null); },
      getTooltip: (info) => {
        if (info.layer?.id !== "cells" || !info.object) return null;
        const c = info.object as Cell;
        const v = cellValue(c, p.layer, p.post, maxDrone);
        return {
          text: `${tr(p.lang, "cell")} ${c.id}\n${tr(p.lang, "score")} ${fmt(p.lang, v, 2)}`,
          style: { background: "var(--color-paper-2)", color: "var(--color-ink)", border: "1px solid var(--color-rule-2)", borderRadius: "6px", fontFamily: "var(--font-outlier)", fontSize: "13px", padding: "6px 8px" },
        };
      },
    });
  }, [layers, p, maxDrone]);

  return <div ref={box} className="map" role="application" aria-label="map" />;
}
