// Muğla pilotu: harita ortada, sıralı bilgi yanda. Her kayıt sunucudaki günlüğe yazılır.
import type { Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./pilot.css";
import {
  shortKm, FACILITIES, NEAR_KM, api, roadName, roadsOf, clock, dayClock, describe, differs, distText, hasDir, isOld, loadInfo, missing, nearby, nearest, nextShift, num, people, shapeOf, split, windText, windTo,
  areaApi, type OwnArea, type QuakeIn, type Report,
  type Access, type OwnWater, type Supply, waterApi, type Exit, type FacilityKey, type Forecast, type Hit, type Incident, type LogEntry, type LonLat, type MapInfo, type Near, type PlanItem, type Road, type Roads, type Wind, type WindIn,
} from "./data";
import { TaskBoard, UnitBoard, type Draft, type Item } from "./Board";
import { Saved, Search, zoomFor } from "./Finder";
import { Compass, Dir, WindFields } from "./Compass";
import { ringAt, center, crosses, hectares, insertPoint, inside, kmBearing } from "./geo";
import PilotMap, { MUGLA, tilt, type Pick } from "./PilotMap";
import { Sheet, fitSheet } from "./Sheet";
import { COLORS, LAND, RINGS_KM, boundsOf, fireBounds, type Theme } from "./style";
import { Changes, applyChanges, planChanges, type Change } from "./Changes";
import { OwnWaterList, WaterBox, WaterForm, WaysOut, type Route } from "./Supply";
import { FloodForm, FloodLegend, FloodStatus, FloodTechnical } from "./Flood";
import { FloodSheet } from "./FloodSheet";
import { centreOf, floodChecks, hoodAt, proposeFloodTasks, wetNames, wetOf, type FloodCheck } from "./floodLogic";
import { AreaForm, Areas, ReportMarks, GroundKeys, NEW_QUAKE, QuakeForm, QuakeLegend, QuakeRoads, QuakeStatus, QuakeTechnical, draftOf, type QuakeDraft } from "./Quake";
import { ReadyScreen } from "./Ready";
import { highPoints, shoreOf } from "./coast";
import { READY, farPlaces, singleIn, withOfficial, type SafeArea } from "./readiness";
import { QuakeSheet } from "./QuakeSheet";
import { KIND, bandRings, checksOf, magText, proposeQuakeTasks, ringLine, type Check } from "./quakeLogic";
import { baseId, proposeTasks, type Task } from "./tasks";
import { STATE, active, unitName } from "./units";

type Tab = "durum" | "gorev" | "ekip" | "kayit";
type Phase = "list" | "placing" | "confirm" | "open" | "quake" | "epicentre" | "flood" | "ready";  // son dördü: deprem formu, merkezini haritada seçme, sel formu, depreme hazırlık ekranı
type Mark = "collapse" | "fire" | "flooded" | "landslide" | "trapped";
type Tool = "ring" | "road" | "water" | "area" | "hood" | "wet" | Mark | null;  // açık olayda haritada yapılan iş
type Air = { point: string; data: Forecast | null; old?: boolean } | null;  // data null: tahmin alınamadı ya da olay eski tarihli
const MARK_ASK: Record<Mark, string> = { collapse: "Yıkık binanın yerine dokunun.", fire: "Yangının yerine dokunun.", flooded: "Su basan yere dokunun.", landslide: "Heyelanın yerine dokunun.", trapped: "Mahsur kalan kişilerin yerine dokunun." };
const isMark = (t: Tool): t is Mark => !!t && t in MARK_ASK;
const NO_RING: LonLat[] = [], NO_CHECKS: Check[] = [], NO_WATER: OwnWater[] = [], NO_AREAS: SafeArea[] = [];
const PICK_ZOOM = 11;  // daha uzaktan yapılan işaret kilometrelerce şaşar: önce yakınlaştırılır

const q = () => new URLSearchParams(location.search);
/** Kaynak satırı başlangıçta açık görünür; harita açıklaması çıkınca (i) düğmesine toplanır. */
const foldSources = (m: MlMap) => { const a = m.getContainer().querySelector(".maplibregl-ctrl-attrib"); a?.classList.remove("maplibregl-compact-show"); a?.removeAttribute("open"); };
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** Bilginin nereden geldiği: her biri farklı işaret ve çizgi, yalnız renge dayanmaz. */
function Src({ k }: { k: "forecast" | "manual" }) {
  const t = { forecast: ["◌", "tahmin"], manual: ["✎", "elle girildi"] }[k];
  return <span className={`src src--${k}`}><span aria-hidden="true">{t[0]}</span> {t[1]}</span>;
}

/** Onaylı plan varsa o, yoksa öneriler. Öneride olup planda olmayan yeni iş (ör. rüzgâr değişince) kendiliğinden eklenmez, Changes ile gösterilir: plan görevlinindir. */
const changedAfterPlan = (i: Incident) => { const k = i.log.map((e) => e.kind); return !!i.plan && k.slice(k.lastIndexOf("plan")).some((x) => x === "wind" || x === "perimeter" || x === "road" || x === "quake" || x === "report" || x === "shore"); };
function itemsOf(tips: Task[], i: Incident): Item[] {
  if (!i.plan) return tips.map((t) => ({ ...t, state: "ok", edited: false }));
  return i.plan.items!.map((p) => { const t = tips.find((x) => x.id === baseId(p.id)); return { ...p, why: t?.why, units: t?.units, alt: p.edited ? undefined : t?.alt }; });
}

export default function Pilot() {
  const [info, setInfo] = useState<MapInfo | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [error, setError] = useState<"load" | "save" | null>(null);
  const [theme, setTheme] = useState<Theme>(q().get("tema") === "koyu" ? "dark" : "light");
  const [phase, setPhase] = useState<Phase>("list");
  const [draft, setDraft] = useState<LonLat | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sat, setSat] = useState(false);
  const [showLand, setLand] = useState(true);
  const [shade, setShade] = useState(true), [lowPick, setLowPick] = useState<boolean | null>(null);  // boş: yalnız sel masasında açık
  const [coastPick, setCoastPick] = useState<boolean | null>(null), [coastOpen, setCoastOpen] = useState(false);  // boş: uyarı varken ve hazırlık ekranında kıyı kutusu açıkken
  const [groundPick, setGroundPick] = useState<boolean | null>(null), [areaPick, setAreaPick] = useState<boolean | null>(null);  // boş: zemin yalnız deprem ekranlarında; toplanma alanları selde yalnız elle eklenenler
  const [facilities, setFacilities] = useState<Set<FacilityKey>>(new Set(["fire_station"]));
  const [map, setMap] = useState<MlMap | null>(null);
  const [relief, setRelief] = useState(false);
  const rose = useRef<HTMLDivElement>(null);
  const view3d = (on: boolean) => { if (map && on !== relief) { tilt(map, on); setRelief(on); } };
  // 3D'de harita dönünce pusula da döner
  useEffect(() => {
    if (!map) return;
    const turn = () => rose.current?.style.setProperty("transform", `rotate(${-map.getBearing()}deg)`);
    map.on("rotate", turn);
    return () => { map.off("rotate", turn); };
  }, [map]);
  const [shot, setShot] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>(null);
  const [rings, setRings] = useState<LonLat[][]>([]);  // çizim adımları: "Geri al" bir öncekine döner
  const ring = rings.at(-1) ?? NO_RING;
  const [tab, setTab] = useState<Tab>("durum");
  const [draftUnit, setDraftUnit] = useState<Draft | null>(null);
  const [air, setAir] = useState<Air>(null);
  const [found, setFound] = useState<Hit | null>(null);
  const pin = useMemo(() => found && { name: found.name, at: [found.lon, found.lat] as LonLat }, [found]);

  useEffect(() => { Promise.all([loadInfo(), api.list()]).then(([i, l]) => { setInfo(i); setIncidents(l); }).catch(() => setError("load")); }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const u = q();
    u.set("tema", theme === "dark" ? "koyu" : "acik");
    history.replaceState(null, "", `?${u}`);
  }, [theme]);

  // sekme değişince yeni bölüm baştan görünür
  useEffect(() => { const e = document.querySelector(".pside"); if (e) e.scrollTop = 0; if (e && e.getBoundingClientRect().top < 0) e.scrollIntoView(); }, [tab, current, phase === "ready"]); // eslint-disable-line react-hooks/exhaustive-deps
  const incident = phase === "open" ? incidents.find((i) => i.id === current) ?? null : null;
  const desk = !!incident && incident.hazard !== "wildfire", flood = incident?.hazard === "flood", lowOn = lowPick ?? flood, prep = phase === "ready", coastOn = coastPick ?? (prep ? coastOpen : incident?.shore?.state === "warning"), groundOn = groundPick ?? (!coastOn && (prep || incident?.hazard === "earthquake"));  // desk: ilçe masası (deprem, sel)
  // deprem: ildeki bütün yerleşimlerin kontrol sırası ve masanın ilçesi
  const checks = useMemo(() => (info && incident && desk ? (flood ? floodChecks(info, incident) : checksOf(info, incident)) : NO_CHECKS), [info, incident, desk, flood]);
  const local = useMemo(() => checks.filter((c) => c.n.district === incident?.district), [checks, incident]);
  const [areas, setAreas] = useState<OwnArea[]>([]), [quakeDraft, setQuakeDraft] = useState<QuakeDraft>(NEW_QUAKE), [parent, setParent] = useState<number | null>(null);
  const safe = useMemo(() => withOfficial(areas), [areas]), showAreas = areaPick ?? !flood, drawn = useMemo(() => (areaPick === false ? NO_AREAS : showAreas ? safe : safe.filter((a) => a.own != null)), [areaPick, showAreas, safe]);
  // kıyı katmanı açıkken alçaktaki alanlar "gidilmez" görünür, yüksek yerler eklenir
  const shoreDistrict = prep ? READY.district : incident?.district ?? null, shown = useMemo(() => (!coastOn || !info ? drawn : [...drawn.map((a) => (a.coast === "low" ? { ...a, mark: "low" as const } : a)), ...[...highPoints(shoreOf(info, shoreDistrict, 1))].map(([lon, lat]) => ({ name: "Yüksek yer", lon, lat, mark: "up" as const }))]), [coastOn, info, drawn, shoreDistrict]);
  const gaps = useMemo(() => (info && prep ? farPlaces(info).slice(0, 8).map((f) => ({ name: f.name, at: f.at, state: "none" })) : []), [info, prep]);
  useEffect(() => { areaApi.list().then(setAreas).catch(() => null); }, []);
  const near = useMemo(() => (desk ? local.map((c) => c.n) : info && incident ? nearby(info, incident, incident.wind) : []), [info, incident, desk, local]);
  // numaralanan yerler: boyalı dilimin içindekiler; orada yerleşim yoksa o yöndeki ilk iki yer
  const front = useMemo(() => { if (desk) return local.filter((c) => c.state !== "ok").slice(0, 8).map((c) => ({ ...c.n, state: c.state })); const d = near.filter((n) => n.downwind), close = d.filter((n) => n.km <= RINGS_KM[2]); return close.length ? close.slice(0, 5) : d.slice(0, 2); }, [near, desk, local]);
  const shock = useMemo(() => (info && incident && desk ? { at: incident.quake && ([incident.quake.lon, incident.quake.lat] as LonLat), label: incident.quake ? magText(incident.quake) : "", rings: incident.quake ? bandRings(info, incident).map((km) => ringLine(incident.quake!, km)) : [], reports: incident.reports, roads: incident.roads } : null), [info, incident, desk]);
  const wet = useMemo(() => (info && incident && flood ? wetOf(info, incident, checks as FloodCheck[]) : null), [info, incident, flood, checks]);
  const fire = useMemo(() => {
    if (desk) return null;
    const point: LonLat | null = incident ? [incident.lon, incident.lat] : phase === "confirm" ? draft : null;
    return point && { point, shape: incident ? shapeOf(incident) : [point], drawn: !!incident?.ring, wind: incident?.wind ?? null, roads: incident?.roads ?? [] };
  }, [incident, draft, phase, desk]);
  // yol durumu: kapatılan yol ya da sınır değişince sunucu yeniden hesaplar
  const [access, setAccess] = useState<{ key: string; data: Access | null } | null>(null);
  const roadKey = incident ? JSON.stringify([incident.id, incident.ring, incident.roads.map((r) => r.at)]) : "";
  useEffect(() => {
    if (!roadKey) return;
    let live = true;
    api.access(JSON.parse(roadKey)[0]).then((data) => live && setAccess({ key: roadKey, data })).catch(() => live && setAccess({ key: roadKey, data: null }));
    return () => { live = false; };
  }, [roadKey]);
  const roads = useMemo(() => (incident && access?.key === roadKey && access.data ? roadsOf(access.data, incident, near) : null), [access, roadKey, incident, near]);
  // su, itfaiye, çıkış yolları: rüzgâra ve eklenen su noktalarına da bağlı
  const [own, setOwn] = useState<OwnWater[]>([]), [route, setRoute] = useState<Route | null>(null), [spot, setSpot] = useState<LonLat | null>(null);
  useEffect(() => { waterApi.list().then(setOwn).catch(() => null); }, []);
  const [supplies, setSupplies] = useState<{ key: string; data: Supply | null } | null>(null);
  const supplyKey = incident && !desk ? JSON.stringify([incident.id, incident.ring, incident.roads.map((r) => r.at), incident.wind && [incident.wind.from_deg, incident.wind.kmh], own.map((w) => w.id)]) : "";
  useEffect(() => {
    setRoute(null);  // eski yol yeni duruma uymayabilir
    if (!supplyKey) return;
    let live = true;
    api.supply(JSON.parse(supplyKey)[0]).then((data) => live && setSupplies({ key: supplyKey, data })).catch(() => live && setSupplies({ key: supplyKey, data: null }));
    return () => { live = false; };
  }, [supplyKey]);
  const supply = supplies?.key === supplyKey ? supplies.data : null;
  const ready = access?.key === roadKey && (desk || supplies?.key === supplyKey);  // hesap bitmeden "gerekmiyor" denmez
  const tips = useMemo(() => (info && incident && ready ? itemsOf(flood ? proposeFloodTasks(info, incident, checks as FloodCheck[], roads, areas) : desk ? proposeQuakeTasks(info, incident, checks, roads, areas) : proposeTasks(info, incident, near, roads, supply, areas), { ...incident, plan: null }) : null), [info, incident, near, roads, supply, ready, desk, flood, checks, areas]);
  useEffect(() => { if (tips && incident && !incident.plan && !dirty) setItems(tips); }, [tips]); // eslint-disable-line react-hooks/exhaustive-deps
  const changes = useMemo(() => (tips && incident && !incident.closed && (dirty || changedAfterPlan(incident)) ? planChanges(items, tips, incident.progress) : []), [tips, incident, dirty, items]);
  const applyThese = (c: Change[]) => { setItems(applyChanges(items, c, tips!)); setDirty(true); };
  const [single, setSingle] = useState<Access | null>(null), [showSingle, setShowSingle] = useState(false);
  useEffect(() => { api.single().then(setSingle).catch(() => null); }, []);
  const exits = useMemo(() => (incident ? roads && (roads.risk.length || roads.cut.length) ? roads : null : showSingle && single ? { risk: prep ? singleIn(info!, single, READY.district) : single.places, cut: [] } : null), [incident, roads, showSingle, single, prep, info]);
  const others = useMemo(() => (desk ? NO_RING : incidents.filter((i) => !i.closed && i.id !== incident?.id).map((i): LonLat => [i.lon, i.lat])), [incidents, incident, desk]);

  /** Olayın harita kutusu. Deprem merkezi çok uzaksa kutuya girmez: ilçe okunmaz olur. */
  const frame = (i: Incident): [LonLat, LonLat] => {
    if (i.hazard === "wildfire") return fireBounds({ shape: shapeOf(i), wind: i.wind }, front.map((n) => n.at));
    if (i.shore?.state === "warning") { const l = shoreOf(info!, i.district, 1).slice(0, 8); if (l.length) return boundsOf(l.flatMap((p) => (p.high ? [p.at, p.high.at] : [p.at]))); }
    const at = front.map((n) => n.at).concat(i.reports.filter((r) => r.kind !== "ok").flatMap((r) => r.ring ?? [r.at])), mid = at[0] ?? [i.lon, i.lat];
    if (!i.quake && at.length) return boundsOf(at);
    return boundsOf(at.concat(kmBearing(mid, [i.lon, i.lat]).km <= 45 || !at.length ? [[i.lon, i.lat]] : []));
  };
  const toIncident = () => { if (map && incident) map.fitBounds(frame(incident), { maxZoom: 14, padding: desk ? { top: 90, right: 90, bottom: 90, left: 60 } : { top: 56, right: 48, bottom: 72, left: 24 }, duration: 700 }); };
  useEffect(() => {
    if (!map || !incident) return;
    setFound(null); toIncident();
    foldSources(map);
  }, [map, incident?.id, incident?.wind, incident?.ring, incident?.lon, incident?.lat, incident?.shore?.state]); // eslint-disable-line react-hooks/exhaustive-deps

  // hava tahmini: olay yeri belli olunca ve açık kaldıkça 10 dakikada bir
  const airPoint = phase === "confirm" ? draft : incident && !incident.closed && !desk ? ([incident.lon, incident.lat] as LonLat) : null, airKey = airPoint?.join() ?? "";
  useEffect(() => {
    if (!airPoint) return;
    let live = true;
    const load = () => api.weather(airPoint).then((d) => live && setAir({ point: airKey, data: d })).catch(() => live && setAir({ point: airKey, data: null }));
    load();
    const t = setInterval(load, 600_000);
    return () => { live = false; clearInterval(t); };
  }, [airKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const here: Air = incident && isOld(incident.started_at) ? { point: airKey, data: null, old: true } : air?.point === airKey ? air : null;

  const onPick = useCallback(({ at: p, zoom, loaded, water, road }: Pick) => {
    if (tool === "wet" && !ring.length) { setHint("Dokunup bırakmayın: basılı tutarak suyun çevresini dolaşın."); return; }
    if (tool === "ring" || tool === "wet") { setRings((r) => (r.at(-1)!.length < 200 ? [...r, insertPoint(r.at(-1)!, p)] : r)); setHint(null); return; }
    if (tool === "road") {
      if (!road) { setHint(loaded ? "Burada yol yok. Yakınlaştırıp yolun üstüne dokunun." : "Yol haritası yüklenmedi, yol seçilemiyor. Birkaç saniye sonra yeniden dokunun."); return; }
      if (!busy) void addRoad({ id: `y${Date.now().toString(36)}`, at: road.at, name: road.name ?? `${nearest(info!, road.at)?.n[0]} yakınındaki yol`, closed: true });
      return;
    }
    if (tool === "water" || tool === "area") { setSpot(p); return; }
    if (tool === "hood") {
      if (zoom < 10) { setHint("Yakınlaştırdım. Şimdi mahalleye dokunun."); map?.easeTo({ center: p, zoom: 12, duration: 600 }); return; }
      const c = hoodAt(info!, checks as FloodCheck[], p);
      if (!c) { setHint("Burada kayıtlı mahalle yok. Bunun yerine \"Su alanı çiz\" düğmesini kullanın."); return; }
      const on = c.reports.some((r) => r.id === c.id && r.kind === "flooded");
      if (!busy) void update({ kind: "report", report: { id: c.id, at: c.n.at, place: c.n.name, kind: "flooded", open: !on } }).then((ok) => { if (ok) setHint(on ? `${c.n.name} işareti kaldırıldı.` : `${c.n.name} işaretlendi. Başka mahalle varsa ona da dokunun.`); });
      return;
    }
    if (isMark(tool)) {
      if (!inside(info!.province, p)) { setHint("Burası Muğla sınırı dışında."); return; }
      if (zoom < PICK_ZOOM) { setHint("Yakınlaştırdım. Şimdi tam yerine dokunun."); map?.easeTo({ center: p, zoom: 13, duration: 600 }); return; }
      if (water && tool !== "trapped") { setHint("Burası su. Karadaki yerine dokunun."); return; }
      if (!busy) void addReport({ id: `b${Date.now().toString(36)}`, at: p, place: `${nearest(info!, p)?.n[0]} yakını`, kind: tool, open: true });
      return;
    }
    if (phase === "epicentre") { setQuakeDraft((d) => ({ ...d, mode: "manual", lon: p[0].toFixed(3), lat: p[1].toFixed(3) })); setPhase(current == null ? "quake" : "open"); if (current != null) setEditQuake(true); return; }
    if (phase !== "placing" || !info) return;
    if (!inside(info.province, p)) { setHint("Burası Muğla sınırı dışında. İl içinde bir yere dokunun."); return; }
    if (zoom < PICK_ZOOM) { setHint("Yakınlaştırdım. Şimdi tam yerine dokunun."); map?.easeTo({ center: p, zoom: 12.5, duration: 600 }); return; }
    if (water) { setHint("Burası su. Yangının karadaki yerine dokunun."); return; }
    setHint(loaded ? null : "Su haritası yüklenmedi: noktanın karada olduğunu kontrol edin."); setDraft(p); setPhase("confirm");
  }, [phase, info, map, tool, busy, incident, ring, checks]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Sunucuya yazar; yazılamazsa ekran "kaydedildi" demez. */
  const save = async (work: () => Promise<Incident>): Promise<Incident | null> => {
    setBusy(true); setError(null);
    try {
      const r = await work();
      setIncidents((v) => [r, ...v.filter((i) => i.id !== r.id)].sort((a, b) => b.id - a.id));
      return r;
    } catch { setError("save"); return null; } finally { setBusy(false); }
  };
  const show = (i: Incident) => {
    setCurrent(i.id); setParent(null); setEditQuake(false); setItems(itemsOf(i.hazard !== "wildfire" ? [] : proposeTasks(info!, i, nearby(info!, i, i.wind), null, null, areas), i)); setDirty(false); setError(null); setTool(null); setSpot(null); setRings([]); setTab("durum"); setDraftUnit(null); setPhase("open");
  };
  const toList = () => { setTool(null); setParent(null); setEditQuake(false); setSpot(null); setRings([]); setPhase("list"); setCurrent(null); setDraft(null); setHint(null); setError(null); map?.fitBounds(MUGLA, { duration: 600 }); };
  const start = async (startedAt: string, wind: WindIn) => {
    const r = await save(() => api.open({ mode: "drill", lon: draft![0], lat: draft![1], started_at: new Date(startedAt).toISOString(), wind, ...(parent != null && { parent }) }));
    if (r) show(r);
  };
  const [editQuake, setEditQuake] = useState(false);
  const startQuake = async (quake: QuakeIn | null, at: string | null) => {
    if (editQuake) { if (quake && await update({ kind: "quake", quake })) setEditQuake(false); return; }
    const { district } = quakeDraft, [lon, lat] = centreOf(info!, district);  // büyüklük bilinmiyorsa kaydın yeri ilçe merkezidir
    const r = await save(async () => { const o = await api.open({ hazard: "earthquake", mode: "drill", started_at: at ?? new Date().toISOString(), district, ...(quake ? { quake } : { lon, lat }) }); return quakeDraft.tsunami ? api.add(o.id, { kind: "shore", shore: "warning" }) : o; });
    if (r) { setFacilities((f) => new Set(f).add("hospital")); show(r); }
  };
  const openReady = () => {
    view3d(false); setTool(null); setSpot(null); setError(null); setFound(null); setShowSingle(false); setFacilities((f) => new Set(f).add("hospital")); setPhase("ready"); if (map) foldSources(map);
    const [x, y] = centreOf(info!, READY.district);
    map?.fitBounds(boundsOf([...farPlaces(info!).slice(0, 8).map((f) => f.at), [x, y]]), { padding: 70, duration: 700 }); window.scrollTo({ top: 0 });
  };
  const newQuake = (tsunami = false) => { view3d(false); setTool(null); setSpot(null); setError(null); setShowSingle(false); setQuakeDraft({ ...NEW_QUAKE, tsunami }); setPhase("quake"); };
  const startFlood = async (district: string, at: LonLat) => { const r = await save(() => api.open({ hazard: "flood", mode: "drill", started_at: new Date().toISOString(), district, lon: at[0], lat: at[1] })); if (r) show(r); };
  const addReport = async (report: Report) => { if (await update({ kind: "report", report })) setHint(`İşaretlendi: ${KIND[report.kind].toLocaleLowerCase("tr")}, ${report.place}. Başka varsa ona da dokunun.`); };
  /** Depremden çıkan yangın ayrı bir yangın olayı olur, deprem kaydına bağlanır. */
  const fireFrom = (r: Report) => { const id = incident!.id; setTool(null); setCurrent(null); setParent(id); setHint(null); setDraft(r.at); setPhase("confirm"); };
  /** Durum kaydı (rüzgâr, sınır, yol): onaylanmamış ve düzeltilmemiş öneriler yenilenir, görevlinin düzelttiği işler ezilmez. */
  const update = async (b: Parameters<typeof api.add>[1]) => {
    const r = await save(() => api.add(incident!.id, b));
    if (r && !r.plan && !dirty && r.hazard === "wildfire") setItems(itemsOf(proposeTasks(info!, r, nearby(info!, r, r.wind), roads, supply, areas), r));
    return !!r;
  };
  const changeWind = (wind: WindIn) => update({ kind: "wind", wind });
  const addRoad = async (road: Road) => {
    if (await update({ kind: "road", road })) setHint(road.closed ? `Kapatıldı: ${road.name ?? "adsız yol"}. Başka kapalı yol varsa ona da dokunun.` : null);
  };
  const saveRing = async () => {
    if (crosses(ring)) { setHint("Çizgi kendini kesiyor. Geri alın ya da noktayı çekin."); return; }
    if (await update({ kind: "perimeter", ring })) { setTool(null); setRings([]); }
  };
  /** Çizilen su alanı tek bildirim olur; değdiği mahalleler haritada ve listede kendiliğinden işaretlenir. */
  const touched = useMemo(() => (tool === "wet" && ring.length > 2 && info && incident ? wetNames(info, incident, ring, center(ring)) : []), [tool, ring, info, incident]);
  const saveWet = async () => {
    if (crosses(ring)) { setHint("Çizgi kendini kesiyor. Yeniden çizin ya da noktayı çekin."); return; }
    const place = `${touched.slice(0, 3).join(", ")}${touched.length > 3 ? ` ve ${touched.length - 3} yer daha` : ""}`.slice(0, 120) || "Su alanı";
    if (await update({ kind: "report", report: { id: `s${Date.now().toString(36)}`, at: center(ring), place, kind: "flooded", open: true, ring } })) { setTool(null); setRings([]); }
  };
  const startTool = (t: Tool) => {
    setSpot(null);
    if (t === "water" || t === "area" || !incident) { if (t) view3d(false); setTool(t); setHint(null); setError(null); window.scrollTo({ top: 0 }); return; }
    if (t) view3d(false);  // eğik haritada nokta yanlış yere düşer
    // boş haritaya nokta dizmek yerine hazır bir çember açılır; görevli noktaları yangının kenarına çeker
    const at: LonLat = [incident!.lon, incident!.lat];
    const shape = incident!.ring ?? ringAt([at], 0.25).filter((_, k) => k % 9 === 0 && k < 72);
    setRings(t === "ring" ? [shape] : []);
    if (t === "ring") map?.fitBounds(boundsOf(shape), { padding: { top: 90, bottom: 170, left: 70, right: 90 }, maxZoom: 14.5, duration: 500 });  // noktalar parmakla tutulacak kadar ayrık dursun
    setTool(t); setError(null); window.scrollTo({ top: 0 });
    setHint(t === "wet" && map && map.getZoom() < 11 ? "Önce yakınlaştırırsanız çizim daha doğru olur." : null); };
  const showRoute = (r: Route | null) => {
    setRoute(r);
    if (r && r.line.length) { view3d(false); map?.fitBounds(boundsOf(r.line), { padding: { top: 70, bottom: 80, left: 60, right: 110 }, maxZoom: 15, duration: 700 }); if (matchMedia("(max-width: 900px)").matches) window.scrollTo({ top: 0, behavior: "smooth" }); }
  };
  const edit = (id: string, patch: Partial<Item>) => { setItems((v) => v.map((t) => (t.id === id ? { ...t, ...patch } : t))); setDirty(true); };
  const approve = async () => {
    const r = await save(() => api.add(incident!.id, { kind: "plan", items: items.map(({ id, title, who, state, edited }): PlanItem => ({ id, title, who, state, edited })) }));
    if (r) setDirty(false);
  };
  const closeFromList = (id: number) => save(() => api.add(id, { kind: "close" }));
  const close = async () => { if (await save(() => api.add(incident!.id, { kind: "close" }))) toList(); };
  // çıktı her zaman açık temayla basılır: koyu harita kâğıtta okunmaz
  const print = () => {
    if (!map) return;
    const back = theme;
    setFound(null); setRoute(null); view3d(false);
    let done = false;
    // formdaki resim 108x58 mm'ye kırpılır: kesilen kenar kadar ek boşluk bırakılır
    const { clientWidth: w, clientHeight: h } = map.getContainer(), pad = desk ? 50 : 30, cutX = Math.max(0, (w - (h * 108) / 58) / 2), cutY = Math.max(0, (h - (w * 58) / 108) / 2);
    map.fitBounds(frame(incident!), { padding: { left: pad + cutX, right: pad + cutX, top: pad + cutY, bottom: pad + cutY }, maxZoom: 14, duration: 0 });
    const go = () => {
      if (done) return;
      done = true;
      setShot(map.getCanvas().toDataURL("image/jpeg", 0.85));
      setTimeout(() => { fitSheet(); window.print(); setTheme(back); }, 150);
    };
    const ready = () => { if (map.getContainer().dataset.theme === "light") { map.once("idle", go); map.triggerRepaint(); } else if (!done) setTimeout(ready, 50); };
    setTheme("light");
    ready();
    setTimeout(go, 8000);  // harita karoları gelmezse çıktı yine alınır
  };

  if (error === "load") return <main className="pmsg"><p>Harita veya kayıtlar yüklenemedi. Sayfayı yenileyin; sürerse sunucunun açık olduğunu kontrol edin.</p></main>;
  if (!info) return <main className="pmsg"><p>Harita yükleniyor…</p></main>;
  const marks = incident && desk && <ReportMarks incident={incident} tool={tool} busy={busy} start={startTool} record={update} reopen={(id) => addRoad({ ...incident.roads.find((r) => r.id === id)!, closed: false })} onFire={fireFrom} go={(p) => map?.flyTo({ center: p, zoom: 15, duration: 800 })} />;

  return (
    <div className="pilot" data-mode={incident || phase === "confirm" || phase === "quake" || phase === "flood" ? "drill" : "none"}>
      <header className="ptop">
        <div className="ptop__name"><strong>72 Saat</strong><span>Muğla</span></div>
        {incident && <p className="pmode">TATBİKAT: gerçek olay değil</p>}
        <p className="pproto">Prototip, operasyonel kullanım için değildir</p>
        <div className="ptop__end">
          <button className="pbtn pbtn--quiet" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "Açık tema" : "Koyu tema"}</button>
          <a className="pbtn pbtn--quiet" href="/dogrulama">Doğrulama</a>
        </div>
      </header>
      <div className="pa">
        <div className={phase === "placing" || phase === "epicentre" || tool ? "pmapwrap pmapwrap--placing" : "pmapwrap"}>
          <PilotMap theme={theme} info={info} sat={sat} showLand={showLand} shade={shade} low={lowOn} ground={groundOn} coast={coastOn} holes={prep && !coastOn} facilities={facilities} fire={fire} others={prep ? NO_RING : others} ahead={prep ? gaps : front} relief={relief} exits={exits} route={route} own={desk ? NO_WATER : own} shock={shock} areas={!incident || desk ? shown : NO_AREAS} pin={spot ? { name: tool === "area" ? "Yeni toplanma alanı" : "Yeni su noktası", at: spot } : pin} wet={wet} lasso={tool === "wet" && !ring.length} onLasso={(r) => { if (crosses(r)) setHint("Çizgi kendini kesti. Yeniden çizin."); else { setRings([r]); setHint(null); } }} draft={ring} onRing={(r) => { setRings((v) => [...v, r]); setHint(crosses(r) ? "Çizgi kendini kesiyor. Noktayı başka yere çekin." : null); }} onPick={onPick} onReady={setMap} />
          <div className="prose"><div ref={rose}><Compass to={incident && hasDir(incident.wind) ? incident.wind.from_deg + 180 : null} size={84} /></div>
            {phase !== "placing" && !tool && <div className="p3d">
              <button type="button" aria-pressed={relief} aria-label={relief ? "Düz haritaya dön" : "Araziyi 3 boyutlu göster"} onClick={() => view3d(!relief)}>{relief ? "2D" : "3D"}</button>
              {relief && <><button type="button" aria-label="Haritayı sola çevir" onClick={() => map?.easeTo({ bearing: map.getBearing() - 45, duration: 500 })}>↺</button><button type="button" aria-label="Haritayı sağa çevir" onClick={() => map?.easeTo({ bearing: map.getBearing() + 45, duration: 500 })}>↻</button></>}
            </div>}</div>
          <div className="pleft">
            {!tool && phase !== "confirm" && phase !== "quake" && phase !== "flood" && <><Search onClear={() => setFound(null)} center={() => { const p = map?.getCenter(); return p ? [p.lng, p.lat] : null; }} onGo={(h) => { setFound(h); map?.flyTo({ center: [h.lon, h.lat], zoom: zoomFor(h), duration: 900 }); }} />
              <Saved suggest={found} view={() => map && { at: [map.getCenter().lng, map.getCenter().lat], zoom: Math.round(map.getZoom() * 10) / 10 }} back={incident ? toIncident : null}
                onHome={() => { setFound(null); map?.fitBounds(MUGLA, { duration: 700 }); }} onGo={(p) => { setFound(null); map?.flyTo({ center: [p.lon, p.lat], zoom: p.zoom, duration: 900 }); }} /></>}
            <Layers info={info} sat={sat} setSat={setSat} showLand={showLand} setLand={setLand} shade={shade} setShade={setShade} low={lowOn} setLow={setLowPick} ground={groundOn} setGround={setGroundPick} coast={coastOn} setCoast={setCoastPick} areas={showAreas} setAreas={setAreaPick} facilities={facilities} setFacilities={setFacilities} theme={theme} />
          </div>
          {phase === "placing" && <div className="pplace" role="status">
            <p><strong>Yangının yerine dokunun.</strong> {hint ?? "Yaklaşık yer yeterli."}</p>
            <button className="pbtn" onClick={toList}>Vazgeç</button>
          </div>}
          {phase === "epicentre" && <div className="pplace" role="status"><p><strong>Depremin merkezine dokunun.</strong> Denizde veya komşu ilde olabilir.</p>
            <button className="pbtn" onClick={() => { if (current == null) setPhase("quake"); else { setPhase("open"); setEditQuake(true); } }}>Vazgeç</button></div>}
          {tool === "area" && <div className="pplace" role="status">
            {spot ? <AreaForm key={spot.join()} at={spot} saved={(l) => { setAreas(l); startTool(null); }} cancel={() => startTool(null)} />
              : <><p><strong>Toplanma alanının yerine dokunun.</strong></p><button className="pbtn" onClick={() => startTool(null)}>Vazgeç</button></>}
          </div>}
          {isMark(tool) && <div className="pplace" role="status"><p><strong>{MARK_ASK[tool]}</strong> {error === "save" ? "Kayıt yapılamadı, yeniden deneyin." : hint ?? "Yaklaşık yer yeterli."}</p>
            <button className="pbtn pbtn--main" onClick={() => startTool(null)}>Bitti</button></div>}
          {tool === "water" && <div className="pplace" role="status">
            {spot ? <WaterForm key={spot.join()} at={spot} saved={(l) => { setOwn(l); startTool(null); }} cancel={() => startTool(null)} />
              : <><p><strong>Su noktasının yerine dokunun.</strong> Hidrant, depo, havuz veya gölet.</p><button className="pbtn" onClick={() => startTool(null)}>Vazgeç</button></>}
          </div>}
          {tool === "hood" && <div className="pplace" role="status"><p><strong>Su basan mahalleye dokunun.</strong> {error === "save" ? "Kayıt yapılamadı, yeniden deneyin." : hint ?? "Yeniden dokunursanız işaret kalkar."}</p>
            <button className="pbtn pbtn--main" onClick={() => startTool(null)}>Bitti</button></div>}
          {tool === "wet" && <div className="pplace" role="status">
            {!ring.length ? <><p><strong>Basılı tutup suyun çevresini çizin.</strong> {hint ?? "Bırakınca alan kapanır. Harita iki parmakla veya tekerlekle hareket eder."}</p><button className="pbtn" onClick={() => startTool(null)}>Vazgeç</button></>
              : <><p><strong>Yaklaşık {num(Math.max(1, Math.round(hectares(ring))))} hektar{touched.length ? `: ${touched.slice(0, 4).join(", ")}${touched.length > 4 ? ` ve ${touched.length - 4} yer daha` : ""}` : ""}.</strong> {error === "save" ? "Kayıt yapılamadı, yeniden deneyin." : hint ?? "Beyaz noktaları çekerek düzeltebilirsiniz."}</p>
                <button className="pbtn" onClick={() => { setRings([]); setHint(null); }}>Yeniden çiz</button><button className="pbtn" onClick={() => startTool(null)}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy} onClick={saveWet}>Kaydet</button></>}
          </div>}
          {(tool === "ring" || tool === "road") && <div className="pplace" role="status">
            <p><strong>{tool === "ring" ? "Beyaz noktaları tutup yangının kenarına çekin." : "Kapalı yolun üstüne dokunun."}</strong> {error === "save" ? "Kayıt yapılamadı, yeniden deneyin." : hint ?? (tool === "ring" ? `Boş yere dokunursanız sınır oraya uzar. Yaklaşık ${num(Math.round(hectares(ring)))} hektar.` : "Kapanmanın olduğu yere yakın dokunun.")}</p>
            {tool === "ring" ? <><button className="pbtn" disabled={rings.length < 2} onClick={() => { setRings(rings.slice(0, -1)); setHint(null); }}>Geri al</button>
              <button className="pbtn" onClick={() => startTool(null)}>Vazgeç</button><button className="pbtn pbtn--main" disabled={rings.length < 2 || busy} onClick={saveRing}>Kaydet</button></>
              : <button className="pbtn pbtn--main" onClick={() => startTool(null)}>Bitti</button>}
          </div>}
          {incident?.hazard === "earthquake" && !tool && <QuakeLegend incident={incident} areas={showAreas} ground={groundOn} coast={coastOn} />}
          {prep && !tool && <div className="psteps" aria-label="Harita açıklaması"><span className="pkey"><i className="pkey__far">1</i>Alana uzak yer</span><GroundKeys areas={showAreas} ground={groundOn} holes={!coastOn} coast={coastOn} /></div>}
          {flood && !tool && phase === "open" && <FloodLegend low={lowOn} incident={incident!} />}
          {incident && !desk && !tool && <Legend theme={theme} wind={incident.wind} exit={!!exits?.risk.length} />}
        </div>
        <aside className="pside">
          {incident ? <>
            <button className="plink pback" onClick={toList}>← Olay listesi</button>
            {incident.closed && <p className="pwarn">Bu olay kapandı, değiştirilemez.</p>}
            <nav className="ptabs" aria-label="Olay bölümleri">{([["durum", "Durum"], ["gorev", `Görevler${items.length ? ` (${items.filter((t) => t.state === "ok").length})` : ""}`], ["ekip", `Ekipler${incident.units.some(active) ? ` (${incident.units.filter(active).length})` : ""}`], ["kayit", "Kayıtlar"]] as [Tab, string][]).map(([k, t]) =>
              <button key={k} aria-current={tab === k ? "page" : undefined} onClick={() => setTab(k)}>{t}</button>)}</nav>
            {incident.parent != null && incidents.some((i) => i.id === incident.parent) && <p>Bu yangın bir depremin ardından çıktı. <button className="plink" onClick={() => show(incidents.find((i) => i.id === incident.parent)!)}>Deprem kaydını aç</button></p>}
            {tab === "durum" && desk && <>{flood ? <FloodStatus key={incident.id} incident={incident} checks={local as FloodCheck[]} all={checks as FloodCheck[]} busy={busy} record={update} tools={marks} /> : <QuakeStatus key={incident.id} info={info} incident={incident} checks={local} others={checks} own={areas} areas={safe} roads={roads} busy={busy} record={update} onEdit={() => { setQuakeDraft(draftOf(incident)); setEditQuake(true); }} go={(p, zoom = 15) => { map?.flyTo({ center: p, zoom, duration: 800 }); }} />}
              {error === "save" && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
              {!flood && marks}
              {incidents.some((i) => i.parent === incident.id) && <section><h2>Bu depreme bağlı yangınlar</h2><ul className="pinc">{incidents.filter((i) => i.parent === incident.id).map((i) => <li key={i.id}><button onClick={() => show(i)}><strong>{describe(info, [i.lon, i.lat])}</strong><span>{i.closed ? "kapandı" : "açık"}</span></button></li>)}</ul></section>}
              <QuakeRoads roads={roads} failed={access?.key === roadKey && !access.data} district={incident.district} />
              <Areas info={info} list={areas} set={setAreas} district={incident.district} add={incident.closed ? null : () => startTool("area")} go={(p) => map?.flyTo({ center: p, zoom: 15, duration: 800 })} /></>}
            {tab === "durum" && !desk && <><Status key={incident.id} info={info} incident={incident} near={near} front={front} air={here} changeWind={changeWind} busy={busy} />
              <Marks incident={incident} tool={tool} busy={busy} startTool={startTool} clearRing={() => update({ kind: "perimeter", ring: null })} addRoad={addRoad} />
              <Exits roads={roads} failed={access?.key === roadKey && !access.data} near={near} />
              <WaysOut supply={supply} near={near} wind={hasDir(incident.wind)} route={route} setRoute={showRoute} />
              <WaterBox info={info} supply={supply} failed={supplies?.key === supplyKey && !supplies.data} route={route} setRoute={showRoute} add={incident.closed ? null : () => startTool("water")} />
              <Places list={near} /></>}
            {tab === "gorev" && <Changes list={changes} apply={applyThese} />}
            {tab === "gorev" && <TaskBoard incident={incident} items={items} dirty={dirty} busy={busy} edit={edit} add={(t) => { setItems((v) => [...v, t]); setDirty(true); }} record={update} assign={(type, task) => { setDraftUnit({ type, task }); setTab("ekip"); }} />}
            {tab === "ekip" && <UnitBoard incident={incident} items={items} near={front.concat(near.filter((n) => !n.downwind))} busy={busy} draft={draftUnit} setDraft={setDraftUnit} record={update} />}
            {tab === "kayit" && <><Log incident={incident} />{flood ? <FloodTechnical info={info} /> : desk ? <QuakeTechnical info={info} /> : <Technical info={info} />}{!incident.closed && <button className="pbtn" disabled={busy} onClick={close}>Olayı kapat</button>}</>}
            {tab === "durum" && !incident.plan && !incident.closed ? <div className="papprove">{error === "save" && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}<button className="pbtn pbtn--main" onClick={() => setTab("gorev")}>Yapılacak görevlere geç</button></div>
              : <Approve incident={incident} count={items.filter((t) => t.state === "ok").length} dirty={dirty} busy={busy} failed={error === "save"} approve={approve} print={print} ready={ready} changes={changes.length} look={tab === "gorev" ? null : () => setTab("gorev")} />}
          </> : prep ? <ReadyScreen info={info} single={single} areas={areas} setAreas={setAreas} go={(p, zoom = 15) => map?.flyTo({ center: p, zoom, duration: 800 })} add={() => startTool("area")} onQuake={() => newQuake()} onBack={() => { setShowSingle(false); toList(); }} showExits={setShowSingle} showCoast={setCoastOpen} />
          : <List onReady={openReady} info={info} areas={areas} setAreas={setAreas} onArea={() => startTool("area")} go={(p) => map?.flyTo({ center: p, zoom: 15, duration: 900 })} onFlood={() => { view3d(false); setTool(null); setSpot(null); setError(null); setPhase("flood"); }} onQuake={newQuake} own={own} setOwn={setOwn} onWater={() => startTool("water")} onOwn={(w) => map?.flyTo({ center: [w.lon, w.lat], zoom: 15, duration: 900 })} single={single} showSingle={showSingle} setShowSingle={setShowSingle} onPlace={(e) => map?.flyTo({ center: e.at, zoom: 12, duration: 900 })} incidents={incidents} onClose={closeFromList} busy={busy} failed={error === "save"} placing={phase === "placing"} onStart={() => { view3d(false); setTool(null); setSpot(null); setHint(null); setPhase("placing"); window.scrollTo({ top: 0 }); }} onOpen={show} />}
        </aside>
      </div>
      {phase === "confirm" && draft && <Confirm where={describe(info, draft)} note={hint} air={here} busy={busy} failed={error === "save"} onStart={start} onCancel={() => { const p = incidents.find((i) => i.id === parent); if (p) show(p); else toList(); }} />}
      {(phase === "quake" || (editQuake && phase === "open")) && <QuakeForm info={info} draft={quakeDraft} set={setQuakeDraft} stage={!editQuake ? "new" : incident?.quake ? "fix" : "add"} busy={busy} failed={error === "save"} onPick={() => { setEditQuake(false); setPhase("epicentre"); }} onStart={startQuake} onCancel={() => { if (editQuake) setEditQuake(false); else toList(); }} />}
      {phase === "flood" && <FloodForm info={info} busy={busy} failed={error === "save"} onStart={startFlood} onCancel={toList} />}
      {flood && <FloodSheet info={info} incident={incident} all={checks as FloodCheck[]} roads={roads} areas={areas} shot={shot} low={lowOn} />}
      {incident?.hazard === "earthquake" && <QuakeSheet info={info} incident={incident} all={checks} roads={roads} areas={areas} shot={shot} />}
      {incident && !desk && <Sheet info={info} incident={incident} near={near} roads={roads} supply={supply} forecast={here?.data ?? null} shot={shot} sat={sat} />}
    </div>
  );
}

function List({ onReady, onClose, busy, failed, areas, setAreas, onArea, go, onQuake, onFlood, info, incidents, placing, onStart, onOpen, single, showSingle, setShowSingle, onPlace, own, setOwn, onWater, onOwn }: { onReady: () => void; onClose: (id: number) => Promise<unknown>; busy: boolean; failed: boolean; areas: OwnArea[]; setAreas: (l: OwnArea[]) => void; onArea: () => void; go: (p: LonLat) => void; onQuake: (tsunami?: boolean) => void; onFlood: () => void; own: OwnWater[]; setOwn: (l: OwnWater[]) => void; onWater: () => void; onOwn: (w: OwnWater) => void; single: Access | null; showSingle: boolean; setShowSingle: (v: boolean) => void; onPlace: (e: Exit) => void; info: MapInfo; incidents: Incident[]; placing: boolean; onStart: () => void; onOpen: (i: Incident) => void }) {
  const open = incidents.filter((i) => !i.closed), past = incidents.filter((i) => i.closed);
  const [ask, setAsk] = useState<number | null>(null);   // kapatılması sorulan olay
  const row = (i: Incident) => <li key={i.id} className={i.closed ? undefined : "pinc__open"}><button onClick={() => onOpen(i)}><strong>{i.hazard === "flood" ? `Sel ve heyelan, ${i.district}` : i.hazard === "earthquake" && !i.quake ? `Deprem, ${i.district} (büyüklüğü bilinmiyor)${i.shore?.state === "warning" ? ", tsunami uyarısı var" : ""}` : `${i.quake ? `${magText(i.quake)}, ` : ""}${describe(info, [i.lon, i.lat])}`}</strong>
    <span>{i.hazard === "earthquake" ? `Deprem tatbikatı (${i.district}),` : i.hazard === "flood" ? "Sel tatbikatı," : "Yangın tatbikatı,"} {dayClock(i.started_at)}{i.closed ? "" : i.plan ? ", plan onaylı" : ", plan onaylanmadı"}</span></button>
    {!i.closed && (ask === i.id ? <div className="pinc__ask" role="alertdialog" aria-label="Olayı kapat"><p>Bu olay kapatılsın mı? Kaydı durur, ama yeniden açılamaz.</p><button className="pbtn pbtn--s" autoFocus onClick={() => setAsk(null)}>Vazgeç</button><button className="pbtn pbtn--s pbtn--main" disabled={busy} onClick={() => void onClose(i.id).then(() => setAsk(null))}>Kapat</button></div>
      : <button className="pbtn pbtn--s pinc__x" aria-label={`Kapat: ${i.hazard === "flood" ? `sel, ${i.district}` : i.hazard === "earthquake" && !i.quake ? `deprem, ${i.district}` : describe(info, [i.lon, i.lat])}`} onClick={() => setAsk(i.id)}>Kapat</button>)}</li>;
  return <section className="pidle">
    <h1>Yeni olay bildir</h1>
    {failed && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
    <div className="pstartrow"><button className="pbtn pbtn--main" disabled={placing} onClick={onStart}>{placing ? "Haritada yeri seçin" : "Yangın bildir"}</button><button className="pbtn pbtn--main" disabled={placing} onClick={() => onQuake()}>Deprem bildir</button><button className="pbtn pbtn--main" disabled={placing} onClick={onFlood}>Sel bildir</button><button className="pbtn" disabled={placing} onClick={() => onQuake(true)}>Tsunami uyarısı</button></div>
    {open.length === 0 && <p>Yangında yeri haritada işaretlenir, deprem ve selde ilçe seçilir. Durum özeti ve belediyenin yapabileceği ilk işler hazırlanır.</p>}
    <h2>{open.length ? `${open.length} açık olay var` : "Açık olay yok"}</h2>
    {open.length > 0 && <ul className="pinc">{open.map(row)}</ul>}
    <button className="pprep" onClick={onReady}><strong>Fethiye depreme hazır mı?</strong><span>Toplanma alanları, riskli zemin, kıyı, uzak kalan mahalleler</span></button>
    {past.length > 0 && <details><summary>Kapanan olaylar ({past.length})</summary><ul className="pinc">{past.map(row)}</ul></details>}
    {single && <details onToggle={(e) => setShowSingle(e.currentTarget.open)}><summary>Tek çıkışlı yerleşimler ({single.places.length})</summary><SingleList info={info} single={single} shown={showSingle} onPlace={onPlace} /></details>}
    <details><summary>Eklenen su noktaları ({own.length})</summary><p>Hidrant ve depo gibi açık haritada olmayan yerleri buraya ekleyin; olaylarda uzaklıkları hesaplanır.</p><OwnWaterList list={own} set={setOwn} go={onOwn} /><button className="pbtn pbtn--s" onClick={onWater}>+ Su noktası ekle</button></details>
    <Areas info={info} list={areas} set={setAreas} district={null} add={onArea} go={go} />
    <details><summary>Eksik veriler ({missing(info).length})</summary><ul>{missing(info).map((m) => <li key={m}>{m}</li>)}</ul></details>
  </section>;
}

const windOf = (deg: string, kmh: string): WindIn => (deg === "" ? null : { from_deg: Number(deg), kmh: Number(kmh) });

/** Rüzgâr nereden gelsin: tahmin, elle ya da bilinmiyor. Tahmin gelene kadar seçim kilitlenmez. */
type WindMode = "forecast" | "manual" | "none";
function WindChoice({ air, mode, setMode, w, setW }: { air: Air; mode: WindMode; setMode: (m: WindMode) => void; w: { deg: string; kmh: string }; setW: (w: { deg: string; kmh: string }) => void }) {
  const opt = (m: WindMode, label: React.ReactNode, off = false) => <label className="pradio"><input type="radio" name="ruzgar" disabled={off} checked={mode === m} onChange={() => setMode(m)} /><span>{label}</span></label>;
  return <fieldset><legend>Rüzgâr</legend>
    {opt("forecast", <><b>Hava tahminini kullan</b><small>{!air ? "Alınıyor…" : air.data ? `Şu an ${windText(air.data.now)}` : air.old ? "Yalnız güncel olaylarda kullanılır" : "Alınamadı, internet bağlantısını kontrol edin"}</small></>, !!air && !air.data)}
    {mode === "forecast" && air?.data && <WindSource f={air.data} />}
    {opt("manual", <><b>Sahadan bilgi geldi, ben gireceğim</b><small>Muhtar veya ekip rüzgârı söylediyse</small></>)}
    {mode === "manual" && <WindFields {...w} set={(deg, kmh) => setW({ deg, kmh })} />}
    {opt("none", <><b>Şimdilik bilmiyorum</b><small>Yön gösterilmez, sonra eklenebilir</small></>)}
  </fieldset>;
}
/** Tahminin nereden geldiği ve ne kadar güvenileceği, düz dille. */
const WindSource = ({ f }: { f: Forecast }) => <details className="pnote"><summary>Bu tahmin gerçek mi, nereden geliyor?</summary><p>Evet, gerçek hava tahmini: {f.provider} servisinden saat {clock(f.fetched_at)} için alındı. Bu servis, resmî hava merkezlerinin bilgisayar tahminlerini ücretsiz yayımlar. Ama sahada yapılmış bir ölçüm değildir; vadide ve kıyıda rüzgâr farklı esebilir. Sahadan bilgi gelirse onu girin.</p></details>;
const chosen = (m: WindMode, w: { deg: string; kmh: string }): WindIn => (m === "forecast" ? "forecast" : m === "manual" ? windOf(w.deg, w.kmh) : null);

function Confirm({ where, note, air: live, busy, failed, onStart, onCancel }: { where: string; note: string | null; air: Air; busy: boolean; failed: boolean; onStart: (at: string, w: WindIn) => void; onCancel: () => void }) {
  const [at, setAt] = useState(() => localInput(new Date()));
  const [w, setW] = useState({ deg: "", kmh: "" });
  const [picked, setPicked] = useState<WindMode | null>(null);
  const old = !!at && isOld(at), air: Air = old ? { point: "", data: null, old } : live;
  const mode = picked && !(old && picked === "forecast") ? picked : air && !air.data ? "none" : "forecast";  // görevli seçmediyse tahmin; alınamıyorsa bilinmiyor
  return <div className="pdialog" role="dialog" aria-modal="true" aria-labelledby="cf-h" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
    <form onSubmit={(e) => { e.preventDefault(); onStart(at, chosen(mode, w)); }}>
      <h2 id="cf-h">Yangın {where}</h2>
      {note && <p className="pwarn">{note}</p>}
      <label className="pfield">Ne zaman başladı?<input type="datetime-local" required autoFocus max={localInput(new Date())} value={at} onChange={(e) => setAt(e.target.value)} /></label>
      <WindChoice air={air} mode={mode} setMode={setPicked} w={w} setW={setW} />
      <p className="pwarn">Bu bir tatbikat kaydı olur. Gerçek olay, giriş ve yetki eklenene kadar açılamaz. Gerçek yangında 112'yi arayın.</p>
      {failed && <p className="perr" role="alert">Kayıt yapılamadı. {mode === "forecast" ? "Rüzgârı elle girip yeniden deneyin." : "Bağlantıyı kontrol edip yeniden deneyin."}</p>}
      <div className="pdialog__end"><button type="button" className="pbtn" onClick={onCancel}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy || (mode === "manual" && w.deg === "")}>Tatbikatı başlat</button></div>
    </form>
  </div>;
}


/** Rüzgâr değişimi uyarısı: kayıttaki rüzgâr artık tahmine uymuyorsa ya da önümüzdeki 12 saatte belirgin değişecekse. */
function WindAhead({ info, incident, air, changeWind, busy }: { info: MapInfo; incident: Incident; air: Air; changeWind: (w: WindIn) => Promise<boolean>; busy: boolean }) {
  if (incident.closed || !air) return null;
  if (!air.data) return <p className="pnote">{air.old ? "Olay eski tarihli: güncel hava tahmini uygulanmıyor." : "Hava tahmini şu an alınamıyor. Rüzgârı sahadan öğrenip elle girin."}</p>;
  const { now, hours, provider } = air.data, w = incident.wind, stale = !!w && differs(w, now), next = nextShift(stale || !w ? now : w, air.data);
  const to = next && hasDir(next) ? nearby(info, incident, next).filter((p) => p.downwind).slice(0, 3).map((p) => p.name).join(", ") : "";
  return <>
    {(stale || !w) && <div className="pwarn"><p>{w ? "Tahmine göre rüzgâr şu an kayıttakinden farklı" : "Hava tahmini var"}: {windText(now)}. <Src k="forecast" /></p><button className="plink" disabled={busy} onClick={() => changeWind("forecast")}>Tahmini kaydet</button></div>}
    {next && <div className="pwarn"><p><strong>Saat {clock(next.valid_at)} civarında rüzgâr değişebilir:</strong> {windText(next)}.{hasDir(next) && ` Yangını ${windTo(next)} iter${to ? `; o yönde ${to}` : ""}.`} <Src k="forecast" /></p></div>}
    <details className="plog"><summary>Önümüzdeki saatlerin rüzgâr tahmini</summary><ol>{hours.map((h) => <li key={h.valid_at}><time dateTime={h.valid_at}>{clock(h.valid_at)}</time><span>{windText(h)}</span></li>)}</ol>
      <p className="pnote">Kaynak: {provider}, alındığı saat {clock(air.data.fetched_at)}. Ölçüm değildir; vadide ve kıyıda rüzgâr farklı olabilir, sahadan doğrulatın.</p></details>
  </>;
}

function Marks({ incident, tool, busy, startTool, clearRing, addRoad }: { incident: Incident; tool: Tool; busy: boolean; startTool: (t: Tool) => void; clearRing: () => void; addRoad: (r: Road) => void }) {
  const { ring, roads, closed } = incident;
  if (closed && !ring && !roads.length) return null;
  return <section className="pmarks" aria-labelledby="mk-h"><h2 id="mk-h">Haritada işaretle</h2>
    {!closed && <div className="papprove__row"><button className="pbtn" aria-pressed={tool === "ring"} onClick={() => startTool("ring")}>{ring ? "Yangın sınırını düzelt" : "Yangın sınırını çiz"}</button>
      <button className="pbtn" aria-pressed={tool === "road"} onClick={() => startTool("road")}>Yol kapat</button></div>}
    {ring && <p>Çizilen alan yaklaşık {num(Math.round(hectares(ring)))} hektar <Src k="manual" /> {!closed && <button className="plink" disabled={busy} onClick={clearRing}>Sınırı kaldır</button>}</p>}
    {roads.length > 0 && <ul>{roads.map((r) => <li key={r.id}><span>Kapalı: <strong>{r.name ?? "adsız yol"}</strong> <Src k="manual" /></span>{!closed && <button className="plink" disabled={busy} onClick={() => addRoad({ ...r, closed: false })}>Yeniden aç</button>}</li>)}</ul>}
  </section>;
}

/** Yangın yokken hazırlık listesi: ilçe ilçe, kalabalık olan önce. Açıkken yollar haritada da görünür. */
function SingleList({ info, single, shown, onPlace }: { info: MapInfo; single: Access; shown: boolean; onPlace: (e: Exit) => void }) {
  const rows = useMemo(() => {
    const at = new Map(info.places.map((p) => [`${p[2]},${p[3]}`, p]));
    const by = new Map<string, { e: Exit; pop: number | null }[]>();
    for (const e of single.places) { const p = at.get(e.at.join()); by.set(p?.[4] ?? "Diğer", [...(by.get(p?.[4] ?? "Diğer") ?? []), { e, pop: p?.[5] ?? null }]); }
    return [...by].sort(([a], [b]) => Number(b === "Fethiye") - Number(a === "Fethiye") || a.localeCompare(b, "tr")).map(([d, l]) => [d, l.sort((a, b) => (b.pop ?? 0) - (a.pop ?? 0))] as const);
  }, [info, single]);
  return <div className="psingle"><p>Bu yerlere giden tek araç yolu var. Yol kapanırsa araç giremez. {shown && "Yollar haritada mor görünüyor."}</p>
    {rows.map(([d, l]) => <details key={d} open={d === "Fethiye"}><summary>{d} ({l.length})</summary><ul>{l.map(({ e, pop }) => <li key={e.at.join()}><button type="button" className="plink" onClick={() => onPlace(e)}>{e.name}</button>
      <span>{pop == null ? "nüfus verisi yok" : `yaklaşık ${num(pop >= 1000 ? Math.round(pop / 100) * 100 : Math.round(pop / 10) * 10)} kişi`}, tek yol {shortKm(e.road!.km)}{e.road!.name ? ` (${e.road!.name})` : ""}{e.track ? ", toprak yol da var" : ""}</span></li>)}</ul></details>)}
    <p className="pnote">Açık haritadaki (OSM {single.osm_date.slice(0, 7)}) bağlantılara göre. Haritada eksik yol olabilir; yolun genişliği ve durumu bilinmiyor.</p></div>;
}

/** Yollar: kim yolsuz kaldı, kimin tek çıkışı yangının önünde. */
function Exits({ roads, failed, near }: { roads: Roads | null; failed: boolean; near: Near[] }) {
  if (failed) return <section className="pexits"><h2>Yollar</h2><p>Yol durumu hesaplanamadı.</p></section>;
  if (!roads) return <section className="pexits"><h2>Yollar</h2><p>Yollar denetleniyor…</p></section>;
  const who = (e: Exit) => near.find((n) => n.at[0] === e.at[0] && n.at[1] === e.at[1])!, { cut, risk, one, none } = roads;
  return <section className="pexits" aria-labelledby="ex-h"><h2 id="ex-h">Yollar</h2>
    {cut.length > 0 && <div className="pexit pexit--cut" role="status"><strong>Araç yolu kalmayan yerler</strong><ul>{cut.map((e) => <li key={e.at.join()}><b>{e.name}</b>, {people(who(e))}. {e.track ? "Haritada toprak yol var, geçilip geçilmediği bilinmiyor." : "Haritada başka yol yok."}</li>)}</ul></div>}
    {risk.length > 0 && <div className="pexit"><strong>Tek çıkışı rüzgâr yönünde kalan yerler</strong><ul>{risk.map((e) => <li key={e.at.join()}><b>{e.name}</b>, {people(who(e))}. Tek yol: {roadName(e)}, {shortKm(e.road!.km)}.{e.track ? " Toprak yol da var." : ""}</li>)}</ul></div>}
    {one.length > 0 && <p>Tek çıkışlı, yolu rüzgâr yönünde değil: {one.map((e) => e.name).join(", ")}.</p>}
    {none.length > 0 && <p>Haritada araç yolu bağlantısı bulunamayan: {none.map((e) => e.name).join(", ")}. Kayıt eksik olabilir.</p>}
    {!cut.length && !risk.length && !one.length && !none.length && <p>{NEAR_KM} km içindeki yerleşimlerin en az iki çıkış yolu var.</p>}
    <p className="pnote">Açık haritadaki yollara göre (OSM {roads.osm_date.slice(0, 7)}). Yolun genişliği ve durumu bilinmiyor. Kapanan yolu işaretleyince yeniden hesaplanır.</p>
  </section>;
}

/** İlk bakış: yangın nereye itiliyor, önünde kim var. Numaralar haritadakiyle aynıdır. */
function Status({ info, incident, near, front, air, changeWind, busy }: { info: MapInfo; incident: Incident; near: Near[]; front: Near[]; air: Air; changeWind: (w: WindIn) => Promise<boolean>; busy: boolean }) {
  const [form, setForm] = useState<{ deg: string; kmh: string } | null>(null);
  const [picked, setPicked] = useState<WindMode | null>(null);
  const w = incident.wind, known = hasDir(w), mode = picked ?? (air && !air.data ? "manual" : "forecast"), a = near[0];
  const openForm = () => { setPicked(null); setForm({ deg: w ? String((Math.round(w.from_deg / 45) * 45) % 360) : "", kmh: w ? String(Math.round(w.kmh)) : "" }); };
  return <section className="psum" aria-labelledby="sum-h">
    <div className="pway"><Compass to={known ? w.from_deg + 180 : null} size={104} />
      <div><p>Yangın nereye gidiyor?</p><h1 id="sum-h">{known ? <>Rüzgâr <b>{windTo(w)}</b> itiyor</> : w ? "Rüzgâr çok hafif, belli bir yön yok" : "Rüzgâr girilmedi, yön bilinmiyor"}</h1></div></div>
    <p>Yangın {describe(info, [incident.lon, incident.lat])}. Başlangıç: {dayClock(incident.started_at)}.</p>
    {known && <h2>{front.length ? "Bu yöndeki yerleşimler" : `Bu yönde ${NEAR_KM} km içinde yerleşim yok`}</h2>}
    {known && front.length > 0 && <><ol className="pfront">{front.map((n, k) => <li key={`${n.name}${n.km}`}><b>{k + 1}</b><div><strong>{n.name}</strong><span>{distText(n)}</span></div><span>{people(n)}</span></li>)}</ol>
      <p className="pnote">Numaralar haritadakiyle aynı ve uzaklık sırasıdır. Yangının ne zaman varacağı bilinmiyor. Yangın yana ve rüzgâra karşı da ilerleyebilir. Duman da kabaca rüzgârın ittiği yöne gider.</p></>}
    {!(known && front.includes(a)) && a && <p>En yakın yerleşim: <strong>{a.name}</strong>, {distText(a)}, {people(a)}.</p>}
    <div className="pwindnow"><h2>Rüzgâr</h2><p><strong>{windText(w)}</strong> {w && <Src k={w.source === "forecast" ? "forecast" : "manual"} />}</p>
      {w && w.source !== "forecast" && <p className="pnote">Bu değeri bir görevli girdi, hava tahmini değil.</p>}
      {air?.data?.now.humidity != null && <p>Sıcaklık {num(Math.round(air.data.now.temp_c!))} °C, nem %{num(Math.round(air.data.now.humidity))} <Src k="forecast" /></p>}
      {w?.source === "forecast" && air?.data && <WindSource f={air.data} />}
      {!incident.closed && !form && <button className="pbtn pbtn--s" onClick={openForm}>{w ? "Rüzgârı değiştir" : "Rüzgârı gir"}</button>}
      {form && <form className="pwind" onSubmit={async (e) => { e.preventDefault(); if (mode === "manual" && form.deg === "") return; if (await changeWind(chosen(mode, form))) setForm(null); }}>
        <WindChoice air={air} mode={mode} setMode={setPicked} w={form} setW={setForm} />
        <div className="pdialog__end"><button type="button" className="pbtn" onClick={() => setForm(null)}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy || (mode === "manual" && form.deg === "")}>Kaydet</button></div></form>}
      <WindAhead info={info} incident={incident} air={air} changeWind={changeWind} busy={busy} /></div>
  </section>;
}

/** Yan sütunun altına sabit: onay düğmesi kaydırmadan hep görünür. */
function Approve({ incident, count, dirty, busy, failed, approve, print, changes, look, ready }: { ready: boolean; changes: number; look: (() => void) | null; incident: Incident; count: number; dirty: boolean; busy: boolean; failed: boolean; approve: () => void; print: () => void }) {
  const plan = incident.plan, stale = changedAfterPlan(incident);
  return <div className="papprove">
    {failed && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
    {stale && !incident.closed && <div className="pwarn"><p>Durum, plan onaylandıktan sonra değişti ({incident.hazard === "earthquake" ? "deprem bilgisi, tsunami uyarısı, bildirim" : incident.hazard === "flood" ? "bildirim" : "rüzgâr, sınır"} veya yol). {changes ? `Görevlerde ${changes} değişiklik öneriliyor.` : "Planı gözden geçirip yeniden onaylayın."}</p>
      {changes > 0 && look && <button className="plink" onClick={look}>Değişiklikleri gör</button>}</div>}
    {plan && !dirty && <p className="pok" role="status">✓ Plan saat {clock(plan.at)} onaylandı ve kaydedildi. Kimlik doğrulanmadı.</p>}
    <div className="papprove__row">
      {!incident.closed && (!plan || dirty || stale) && <button className="pbtn pbtn--main" disabled={!count || busy || !ready} onClick={approve}>{!ready ? "Yollar hesaplanıyor…" : plan ? "Yeniden onayla" : `Planı onayla (${count} görev)`}</button>}
      {plan && !dirty && <button className={stale ? "pbtn" : "pbtn pbtn--main"} onClick={print}>Raporu yazdır</button>}
    </div>
  </div>;
}

function Places({ list }: { list: Near[] }) {
  return <details className="pall"><summary>Çevredeki bütün yerleşimler, yakından uzağa</summary>
    <ol className="pplaces">{list.slice(0, 12).map((p) => <li key={`${p.name}${p.km}`}><strong><Dir deg={p.deg} /> {p.name}</strong><span>{distText(p)}</span>
      <span>{people(p)}</span>{p.downwind && <b className="pdown">rüzgâr yönünde</b>}</li>)}</ol>
    {list[0] && split(list[0]) && <p className="pnote">Kişi sayısı bir gecelik tahmindir. Örnek: {list[0].name}, {split(list[0])}.</p>}</details>;
}

const logText = (e: LogEntry, titles: Record<string, string>, hazard: Incident["hazard"]) => ({
  quake: () => `Deprem bilgisi kaydedildi: ${magText(e.quake!)}`, report: () => (e.report!.open ? `Bildirim: ${KIND[e.report!.kind].toLocaleLowerCase("tr")}, ${e.report!.place}` : `Bildirim kaldırıldı: ${e.report!.place}`),
  open: () => e.quake ? `Olay açıldı. Deprem: ${magText(e.quake)} (${e.quake.source === "manual" ? "elle girildi" : e.quake.source})` : e.district ? `Olay açıldı. ${hazard === "flood" ? "Sel ve heyelan" : "Deprem"} masası: ${e.district}${hazard === "flood" ? "" : ", büyüklük bilinmiyor"}` : `Olay açıldı. Rüzgâr: ${windText(e.wind ?? null)}${e.wind?.source === "forecast" ? " (tahmin)" : ""}`, wind: () => `Rüzgâr ${e.wind?.source === "forecast" ? "tahminden kaydedildi" : "elle girildi"}: ${windText(e.wind ?? null)}`,
  shore: () => (e.shore === "warning" ? "Tsunami uyarısı var, kıyı görevleri eklendi" : "Tsunami uyarısı yok ya da kalktı"),
  perimeter: () => (e.ring ? `Yangın sınırı çizildi: yaklaşık ${num(Math.round(hectares(e.ring)))} hektar` : "Yangın sınırı kaldırıldı"), road: () => `Yol ${e.road!.closed ? "kapatıldı" : "yeniden açıldı"}: ${e.road!.name ?? "adsız yol"}`,
  unit: () => `${unitName(e.unit!)} (${e.unit!.owner}, ${e.unit!.place}): ${STATE[e.unit!.state].toLocaleLowerCase("tr")}`,
  task: () => `Görev ${{ todo: "başlamadı", doing: "başladı", done: "bitti" }[e.task!.state]}: ${titles[e.task!.id] ?? e.task!.id}`,
  plan: () => `Plan onaylandı: ${e.items!.filter((i) => i.state === "ok").length} görev`, close: () => "Olay kapatıldı",
})[e.kind]();
function Log({ incident: { log, hazard } }: { incident: Incident }) {
  const titles = Object.fromEntries(log.flatMap((e) => e.items ?? []).map((t) => [t.id, t.title]));
  return <section className="plog"><h2>Kayıtlar, yeniden eskiye</h2><ol>{[...log].reverse().map((e, i) => <li key={i}><time dateTime={e.at}>{clock(e.at)}</time><span>{logText(e, titles, hazard)}</span><small>{e.role}, kimlik doğrulanmadı</small></li>)}</ol></section>;
}

function Technical({ info }: { info: MapInfo }) {
  return <details className="ptech"><summary>Kaynaklar ve varsayımlar</summary><ul>
    <li>Boyalı dilim bir yayılma tahmini değildir: rüzgârın ittiği yönün iki yanında 45'er derecelik açıdır.</li>
    <li>Nüfus: Meta HRSL tahmini, en yakın yerleşim adına toplandı. Resmî mahalle nüfusu değildir.</li>
    <li>Konaklayan: Kültür ve Turizm Bakanlığı {info.visitors.year} geceleme sayıları. İlçe toplamı ve ay dağılımı resmîdir ({info.visitors.year} Ağustos ayında Fethiye'de gecede ortalama {num(Math.round(info.visitors.districts.Fethiye / 1000) * 1000)} kişi, ilçenin yıllık payına göre). Mahallelere dağılım, haritadaki konaklama yerlerinden üç ayrı yöntemle tahmin edilir; en küçük ve en büyük sonuca %25 pay eklenir.</li>
    <li>Mesafe, haritadaki yerleşim merkezine ölçülür; dış mahalle evleri daha yakın olabilir. Sınır çizildiyse mesafe sınırdan ölçülür.</li>
    <li>İtfaiye: Muğla Büyükşehir Belediyesi 2023 faaliyet raporundaki istasyon listesi. Adresi açık veride olmayanlar yerleşim merkezine kondu.</li>
    <li>Rüzgâr tahmini: Open-Meteo (CC BY 4.0), yerden 10 m yükseklik. Sunucu yalnız yaklaşık konumu gönderir.</li>
    <li>Yollar ve yer adları: OpenStreetMap ({info.osm_date}). Arazi örtüsü: ESA WorldCover ({info.landcover_date}).</li>
    <li>Yetkiler: Orman Yangınlarıyla Mücadele Yönetmeliği, 5 Eylül 2026.</li>
  </ul></details>;
}

function Legend({ theme, wind, exit }: { theme: Theme; wind: Wind | null; exit: boolean }) {
  return <div className="psteps" aria-label="Harita açıklaması">
    <span className="pkey">{hasDir(wind) ? <><i style={{ background: COLORS[theme].fire[2], opacity: 0.6 }} />Rüzgârın ittiği yön</> : wind ? "Rüzgâr çok hafif, yön gösterilmiyor" : "Rüzgâr girilmedi, yön gösterilmiyor"}</span>
    {exit && <span className="pkey"><i className="pkey__exit" />Tek çıkış yolu</span>}
    <span className="pkey">Kesik halkalar: {RINGS_KM.join(", ")} km</span></div>;
}

function Layers(p: { info: MapInfo; sat: boolean; setSat: (v: boolean) => void; showLand: boolean; setLand: (v: boolean) => void; shade: boolean; setShade: (v: boolean) => void; low: boolean; setLow: (v: boolean) => void; ground: boolean; setGround: (v: boolean) => void; coast: boolean; setCoast: (v: boolean) => void; areas: boolean; setAreas: (v: boolean) => void; facilities: Set<FacilityKey>; setFacilities: (s: Set<FacilityKey>) => void; theme: Theme }) {
  const toggle = (k: FacilityKey) => { const s = new Set(p.facilities); if (!s.delete(k)) s.add(k); p.setFacilities(s); };
  const land = COLORS[p.theme].land;
  return <details className="players"><summary>Katmanlar</summary><div>
    <span className="pseg" role="group" aria-label="Harita görünümü"><button aria-pressed={!p.sat} onClick={() => p.setSat(false)}>Harita</button><button aria-pressed={p.sat} onClick={() => p.setSat(true)}>Uydu</button></span>
    {!p.sat && <><label className="pcheck"><input type="checkbox" checked={p.showLand} onChange={(e) => p.setLand(e.target.checked)} />Arazi örtüsü <small>ESA, {p.info.landcover_date}</small></label>
      {p.showLand && <ul className="pland">{LAND.map((n, i) => <li key={n}><i style={{ background: land[i] }} />{n}</li>)}</ul>}</>}
    <label className="pcheck"><input type="checkbox" checked={p.shade} onChange={(e) => p.setShade(e.target.checked)} />Dağ ve vadi gölgesi</label>
    <label className="pcheck"><input type="checkbox" checked={p.low} onChange={(e) => p.setLow(e.target.checked)} />Dereye yakın alçak yer <small>tahmin, araziden</small></label>
    <label className="pcheck"><input type="checkbox" checked={p.ground} onChange={(e) => p.setGround(e.target.checked)} />Yumuşak ova zemini <small>tahmin, araziden</small></label>
    <label className="pcheck"><input type="checkbox" checked={p.coast} onChange={(e) => p.setCoast(e.target.checked)} />Alçak kıyı <small>tahmin, tsunami için</small></label>
    <label className="pcheck"><input type="checkbox" checked={p.areas} onChange={(e) => p.setAreas(e.target.checked)} /><b className="pletter pletter--area">T</b>Toplanma alanı <small>Fethiye, Kaymakamlık 2021</small></label>
    {FACILITIES.map((f) => <label key={f.key} className="pcheck"><input type="checkbox" checked={p.facilities.has(f.key)} onChange={() => toggle(f.key)} /><b className="pletter">{f.letter}</b>{f.label} <small>{p.info.facilities[f.key].length}, OSM {p.info.osm_date.slice(0, 7)}{f.note ? `, ${f.note}` : ""}</small></label>)}
    <details className="pmissing"><summary>Veri eksik</summary><ul>{missing(p.info).map((m) => <li key={m}>{m}</li>)}</ul></details>
  </div></details>;
}
