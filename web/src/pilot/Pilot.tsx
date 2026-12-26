// Muğla pilotu: harita ortada, sıralı bilgi yanda. Her kayıt sunucudaki günlüğe yazılır.
import type { Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  shortKm, FACILITIES, NEAR_KM, api, roadName, roadsOf, clock, dayClock, describe, differs, distText, hasDir, isOld, loadInfo, nearby, nearest, nextShift, num, people, shapeOf, windText, windTo,
  areaApi, deptApi, gapApi, loadDetails, phoneApi, type Details, type GapState, type PhoneDoor, type OwnArea, type QuakeIn, type Report,
  type Access, type DrillKey, type OwnWater, type Supply, waterApi, type Exit, type FacilityKey, type Forecast, type Hit, type Incident, type LogEntry, type LonLat, type MapInfo, type Near, type PlanItem, type Road, type Roads, type Wind, type WindIn,
} from "./data";
import { TaskBoard, TeamBoard, useNow, type Item } from "./Board";
import { DrillBar, DrillCard, DrillForm } from "./Drill";
import { Summary, type Tile } from "./Summary";
import { alertsOf, countsOf, sendOf, type Send } from "./alerts";
import { Inbox, hoodText, unseen } from "./Inbox";
import { HereMenu, MarkBar, MarkCard, TOOLS, closeTo, type Mark, type PopAt } from "./MapTools";
import type { MarkKey } from "./marks";
import { Intro, SCENES, SCENE_BOX } from "./Intro";
import { PhonesDialog } from "./Phones";
import { DeptsDialog, type Crew } from "./Depts";
import { Saved, Search, zoomFor } from "./Finder";
import { Compass, Dir, WindFields } from "./Compass";
import { ringAt, center, crosses, hectares, insertPoint, inside, kmBearing } from "./geo";
import PilotMap, { MUGLA, tilt, type Pick } from "./PilotMap";
import { Sheet, fitSheet } from "./Sheet";
import { COLORS, RINGS_KM, boundsOf, fireBounds, type Theme } from "./style";
import { Changes, applyChanges, planChanges, type Change } from "./Changes";
import { OwnWaterList, WaterBox, WaterForm, WaysOut, type Route } from "./Supply";
import { FloodForm, FloodLegend, FloodStatus } from "./Flood";
import { FloodSheet } from "./FloodSheet";
import { centreOf, floodChecks, hoodAt, pastPlaces, proposeFloodTasks, wetNames, wetOf, type FloodCheck } from "./floodLogic";
import { AreaForm, Areas, FormEnd, ReportMarks, GroundKeys, NEW_QUAKE, QuakeForm, QuakeLegend, QuakeRoads, QuakeStatus, draftOf, spotOf, type QuakeDraft } from "./Quake";
import { ReadyScreen, type Trial } from "./Ready";
import { ReadySheet } from "./ReadySheet";
import { gapsOf, necksOf } from "./gaps";
import { Heli } from "./heli";
import { HeliIcon } from "./marks";
import { SiteCard, siteAt, siteCount, sitesOf, type Site } from "./Sites";
import { Layers, type LayerKey, type LayerSet } from "./Layers";
import { Sources } from "./Sources";
import { comingBack, keep, recall } from "./local";
import { highPoints, onCoast, shoreOf } from "./coast";
import { READY, farPlaces, singleIn, withOfficial, type SafeArea } from "./readiness";
import { QuakeSheet } from "./QuakeSheet";
import { KIND, bandRings, factsOf, checksOf, magText, proposeQuakeTasks, ringLine, type Check } from "./quakeLogic";
import { baseId, proposeTasks, type Task } from "./tasks";
import { NEED, active, isExt, jobsOf, stateText, unitName, type DeptState } from "./units";
import "./pilot.css";  // en sonda: harita kütüphanesinin stilinden sonra gelmeli, yoksa haritanın boyu sıfır olur

type Tab = "durum" | "gorev" | "ekip" | "kayit";
type Phase = "intro" | "list" | "placing" | "confirm" | "open" | "quake" | "epicentre" | "flood" | "ready" | "drill";  // deprem formu, merkezini haritada seçme, sel formu, depreme hazırlık ekranı, zamana karşı tatbikat formu
type Tool = "ring" | "road" | "water" | "area" | "hood" | "wet" | "try" | Mark | null;  // açık olayda haritada yapılan iş
type Air = { point: string; data: Forecast | null; old?: boolean } | null;  // data null: tahmin alınamadı ya da olay eski tarihli
const MARK_ASK: Record<Mark, string> = { collapse: "Yıkık binanın yerine dokunun.", fire: "Yangının yerine dokunun.", flooded: "Su basan yere dokunun.", landslide: "Heyelanın yerine dokunun.", trapped: "Mahsur kalan kişilerin yerine dokunun." };
type PopState = { at: PopAt } & ({ pick: Pick } | { ids: string[] } | { sites: Site[]; more: number });  // haritadaki kutu: basılı tutulan yerin menüsü ya da işaretin kartı
const SAT_LOST = "Uydu görüntüsü yüklenemedi, haritaya geçildi.";
const isMark = (t: Tool): t is Mark => !!t && t in MARK_ASK;
const NO_RING: LonLat[] = [], NO_CHECKS: Check[] = [], NO_WATER: OwnWater[] = [], NO_AREAS: SafeArea[] = [], NO_ROADS: Road[] = [];
const PICK_ZOOM = 11;  // daha uzaktan yapılan işaret kilometrelerce şaşar: önce yakınlaştırılır

/** Kaynak satırı başlangıçta açık görünür; harita açıklaması çıkınca (i) düğmesine toplanır. */
const foldSources = (m: MlMap) => { const a = m.getContainer().querySelector(".maplibregl-ctrl-attrib"); a?.classList.remove("maplibregl-compact-show"); a?.removeAttribute("open"); };
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** Bilginin nereden geldiği: her biri farklı işaret ve çizgi, yalnız renge dayanmaz. */
function Src({ k }: { k: "forecast" | "manual" }) {
  const t = { forecast: ["◌", "tahmin"], manual: ["✎", "elle girildi"] }[k];
  return <span className={`src src--${k}`}><span aria-hidden="true">{t[0]}</span> {t[1]}</span>;
}

/** Sunucudan gelen daha yeni kayıt eskisinin yerine geçer. Günlük yalnız uzar; değişmeyen rüzgâr ve sınır aynı nesne kalır ki harita yerinden oynamasın. */
const newer = (list: Incident[], r: Incident) => {
  const o = list.find((i) => i.id === r.id), keep = <T,>(a: T, b: T) => (JSON.stringify(a) === JSON.stringify(b) ? a : b);
  return o && r.log.length > o.log.length ? list.map((i) => (i === o ? { ...r, wind: keep(o.wind, r.wind), ring: keep(o.ring, r.ring) } : i)) : list;
};
/** Onaylı plan varsa o, yoksa öneriler. Öneride olup planda olmayan yeni iş (ör. rüzgâr değişince) kendiliğinden eklenmez, Changes ile gösterilir: plan görevlinindir. */
const changedAfterPlan = (i: Incident) => { const k = i.log.map((e) => e.kind); return !!i.plan && k.slice(k.lastIndexOf("plan")).some((x) => x === "wind" || x === "perimeter" || x === "road" || x === "quake" || x === "report" || x === "shore"); };
function itemsOf(tips: Task[], i: Incident): Item[] {
  if (!i.plan) return tips.map((t) => ({ ...t, state: "ok", edited: false }));
  return i.plan.items!.map((p) => { const t = tips.find((x) => x.id === baseId(p.id)); return { ...p, why: t?.why, units: t?.units, alt: p.edited ? undefined : t?.alt }; });
}

const INTRO = "tanitim-goruldu", THEME = "masa-tema", SAT = "masa-uydu", DESK = "masa-ekran";
/** Masanın kaldığı yer: sayfa yenilenince ya da saha ekranından dönülünce aynı olay, sekme, katmanlar ve harita açılır. */
interface Left { id: number | null; tab: Tab; pick: Partial<LayerSet>; view: [number, number, number] | null }
const left = comingBack() ? recall<Left | null>(DESK, null) : null;
const seenIntro = () => { try { return localStorage.getItem(INTRO) === "1"; } catch { return false; } };
export default function Pilot() {
  const [info, setInfo] = useState<MapInfo | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [error, setError] = useState<"load" | "save" | null>(null);
  const [theme, setTheme] = useState<Theme>(() => (recall<Theme>(THEME, "dark") === "light" ? "light" : "dark"));
  const [phase, setPhase] = useState<Phase>(seenIntro() ? "list" : "intro"), [scene, setScene] = useState(0), [still, setStill] = useState(false);  // still: adım elle seçildi, örnek kendiliğinden ilerlemez
  const [draft, setDraft] = useState<LonLat | null>(null), [quakeDraft, setQuakeDraft] = useState<QuakeDraft>(NEW_QUAKE), [editQuake, setEditQuake] = useState(false);
  const [current, setCurrent] = useState<number | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setBusy] = useState(false);
  const [sat, showSat] = useState(() => recall<boolean>(SAT, true)), [satLost, setSatLost] = useState(false);
  const setSat = (v: boolean) => { showSat(v); setSatLost(false); keep(SAT, v); };
  const [pick, setPick] = useState<Partial<LayerSet>>({});  // görevlinin açıp kapattığı katmanlar; kalanına ekran karar verir, ekran değişince sıfırlanır
  const [coastOpen, setCoastOpen] = useState(false), [groundOpen, setGroundOpen] = useState(false);  // hazırlık ekranında açık kutular
  const [sources, setSources] = useState(false), [floodDistrict, setFloodDistrict] = useState("Fethiye");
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
  const [depts, setDepts] = useState<DeptState[]>([]), [teamList, setTeamList] = useState(false), [sendTo, setSendTo] = useState<Send | null>(null), now = useNow();
  const jobs = useMemo(() => jobsOf(incidents), [incidents]);
  const [pop, setPop] = useState<PopState | null>(null), [last, setLast] = useState<Report | null>(null);  // last: çubuktaki düğmeyle konan son işaret
  useEffect(() => { setPop(null); }, [tool, phase, current, tab]);
  useEffect(() => {
    if (!map) return;
    const shut = (e: { originalEvent?: unknown }) => { setPop((v) => (e.originalEvent || (v && "sites" in v) ? null : v)); };
    map.on("movestart", shut);
    return () => { map.off("movestart", shut); };
  }, [map]);
  const resume = useRef<Left["view"]>(null);
  const [air, setAir] = useState<Air>(null);
  const [found, setFound] = useState<Hit | null>(null);
  const pin = useMemo(() => found && { name: found.name, at: [found.lon, found.lat] as LonLat }, [found]);

  useEffect(() => { Promise.all([loadInfo(), api.list()]).then(([i, l]) => { setInfo({ ...i, facilities: { ...i.facilities, past: pastPlaces() } }); setIncidents(l); }).catch(() => setError("load")); }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => { if (location.search) history.replaceState(null, "", location.pathname); }, []);
  // uydu görüntüsü internetten gelir: hiç karo gelmiyorsa bilgisayardaki haritaya geçilir, seçim değişmez
  useEffect(() => {
    if (!map) return;
    let bad = 0, good = false;
    const ok = (e: { sourceId?: string; tile?: unknown }) => { if (e.sourceId === "sat" && e.tile) good = true; };
    const fail = (e: object) => { const { error, sourceId } = e as { error?: Error; sourceId?: string }; if (sourceId !== "sat") { console.error(error); return; } if (++bad >= 3 && !good) { showSat(false); setSatLost(true); } };
    map.on("sourcedata", ok); map.on("error", fail);
    return () => { map.off("sourcedata", ok); map.off("error", fail); };
  }, [map, sat]);
  useEffect(() => { if (!satLost) return; const t = setTimeout(() => setHint((h) => (h === SAT_LOST ? null : h)), 8000); setHint(SAT_LOST); return () => clearTimeout(t); }, [satLost]);

  // sahadan yazılanlar: açık olay birkaç saniyede bir sorulur (tatbikatta saat çubuğu sorar)
  const watch = phase === "open" && incidents.some((i) => i.id === current && !i.closed && !i.drill) ? current : null;
  useEffect(() => {
    if (watch == null) return;
    let live = true;
    const t = setInterval(() => { api.get(watch).then((r) => live && setIncidents((v) => newer(v, r))).catch(() => null); }, 4000);
    return () => { live = false; clearInterval(t); };
  }, [watch]);
  // sekme değişince yeni bölüm baştan görünür
  useEffect(() => { const e = document.querySelector(".pside"); if (e) e.scrollTop = 0; if (e && e.getBoundingClientRect().top < 0) e.scrollIntoView(); }, [tab, current, phase === "ready"]); // eslint-disable-line react-hooks/exhaustive-deps
  const incident = phase === "open" ? incidents.find((i) => i.id === current) ?? null : null;
  const busy = saving || !!incident?.drill?.paused, over = !!incident?.drill && incident.closed;  // duraklatılan tatbikatta iş yapılmaz
  // haritadaki kısa bilgi yazısı kendiliğinden kalkar
  useEffect(() => { if (!hint || tool || phase !== "open") return; const t = setTimeout(() => setHint(null), 6000); return () => clearTimeout(t); }, [hint, tool, phase]);
  useEffect(() => { if (over) { setTab("durum"); setSendTo(null); setTool(null); } }, [over]);
  const desk = !!incident && incident.hazard !== "wildfire", flood = incident?.hazard === "flood", prep = phase === "ready";  // desk: ilçe masası (deprem, sel)
  // afete göre açılan katmanlar
  const quakeOn = prep || incident?.hazard === "earthquake", warned = incident?.shore?.state === "warning";
  const layers = useMemo((): LayerSet => ({ ...(Object.fromEntries(FACILITIES.map((x) => [x.key, false])) as Record<FacilityKey, boolean>), land: true, shade: true, people: false, single: false, low: flood, coast: prep ? coastOpen : warned, ground: prep && groundOpen && !coastOpen, areas: !flood && incident?.hazard !== "wildfire", fire_station: true, hospital: quakeOn, ...pick }), [flood, prep, coastOpen, groundOpen, warned, quakeOn, incident?.hazard, pick]);
  const { low: lowOn, coast: coastOn, ground: groundOn, areas: showAreas } = layers, areaPick = pick.areas;
  const facilities = useMemo(() => new Set(FACILITIES.map((f) => f.key).filter((k) => layers[k])), [layers]);
  // bildirme formu yan panelde açılır; deprem ve selde panel büyür, harita bütün Muğla'yı gösterir
  const asking = phase === "quake" || phase === "flood" || phase === "drill" || phase === "intro" || (phase === "epicentre" && current == null), spotted = useMemo(() => (phase === "quake" || editQuake ? spotOf(quakeDraft) : null), [phase, quakeDraft, editQuake]);
  const focus = desk ? incident!.district : phase === "quake" || phase === "epicentre" ? quakeDraft.district : phase === "flood" ? floodDistrict : incident || phase === "confirm" ? null : READY.district;
  // deprem: ildeki bütün yerleşimlerin kontrol sırası ve masanın ilçesi
  const checks = useMemo(() => (info && incident && desk ? (flood ? floodChecks(info, incident) : checksOf(info, incident)) : NO_CHECKS), [info, incident, desk, flood]);
  const local = useMemo(() => checks.filter((c) => c.n.district === incident?.district), [checks, incident]);
  const [areas, setAreas] = useState<OwnArea[]>([]), [parent, setParent] = useState<number | null>(null);
  const safe = useMemo(() => withOfficial(areas), [areas]), drawn = useMemo(() => (areaPick === false ? NO_AREAS : showAreas ? safe : safe.filter((a) => a.own != null)), [areaPick, showAreas, safe]);
  // kıyı katmanı açıkken alçaktaki alanlar "gidilmez" görünür, yüksek yerler eklenir
  const shoreDistrict = prep ? READY.district : incident?.district ?? null, shown = useMemo(() => (!coastOn || !info ? drawn : [...drawn.map((a) => (a.coast === "low" ? { ...a, mark: "low" as const } : a)), ...[...highPoints(shoreOf(info, shoreDistrict, 1))].map(([lon, lat]) => ({ name: "Yüksek yer", lon, lat, mark: "up" as const }))]), [coastOn, info, drawn, shoreDistrict]);
  const gaps = useMemo(() => (info && prep ? farPlaces(info).slice(0, 8).map((f) => ({ name: f.name, at: f.at, state: "none" })) : []), [info, prep]);
  const [details, setDetails] = useState<Details>({});
  useEffect(() => { loadDetails().then(setDetails).catch(() => null); }, []);
  useEffect(() => { areaApi.list().then(setAreas).catch(() => null); }, []);
  const near = useMemo(() => (desk ? local.map((c) => c.n) : info && incident ? nearby(info, incident, incident.wind) : []), [info, incident, desk, local]);
  // numaralanan yerler: boyalı dilimin içindekiler; orada yerleşim yoksa o yöndeki ilk iki yer
  const front = useMemo(() => { if (desk) return local.filter((c) => c.state !== "ok").slice(0, 8).map((c) => ({ ...c.n, state: c.state })); const d = near.filter((n) => n.downwind), close = d.filter((n) => n.km <= RINGS_KM[2]); return close.length ? close.slice(0, 5) : d.slice(0, 2); }, [near, desk, local]);
  const shock = useMemo(() => (info && incident && desk ? { at: incident.quake && ([incident.quake.lon, incident.quake.lat] as LonLat), label: incident.quake ? magText(incident.quake) : "", rings: incident.quake ? bandRings(info, incident).map((km) => ringLine(incident.quake!, km)) : [], reports: incident.reports, roads: incident.roads } : incident?.reports.length ? { at: null, label: "", rings: [], reports: incident.reports, roads: NO_ROADS } : null), [info, incident, desk]);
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
  const [trial, setTrial] = useState<Trial | null>(null), [gapStates, setGapStates] = useState<GapState[]>([]);
  useEffect(() => { gapApi.list().then(setGapStates).catch(() => null); }, []);
  const lone = layers.single && single ? (prep ? singleIn(info!, single, READY.district) : single.places) : null;
  const exits = useMemo(() => (incident ? (roads && (roads.risk.length || roads.cut.length)) || lone ? { risk: lone ?? roads!.risk, cut: roads?.cut ?? [] } : null : lone || showSingle || (prep && trial) ? { risk: lone ?? (showSingle && single ? single.places : []), cut: prep ? trial?.cut ?? [] : [] } : null), [incident, roads, showSingle, single, prep, info, layers.single, trial]); // eslint-disable-line react-hooks/exhaustive-deps
  const necks = useMemo(() => (prep && info && single ? necksOf(info, single) : null), [prep, info, single]), gapList = useMemo(() => (prep && info ? gapsOf(info, necks ?? [], depts) : []), [prep, info, necks, depts]);
  /** Yol kapatma denemesi: kayıt açılmaz, sonuç yalnız ekranda durur. */
  const tryRoads = async (at: LonLat[]) => {
    setTrial((t) => ({ at, cut: t?.cut ?? [], one: t?.one ?? [], state: "busy" }));
    try { const r = await api.tryRoads(at); setTrial({ at, ...r, state: "ok" }); if (r.cut.length) { view3d(false); map?.fitBounds(boundsOf([...r.cut.map((e) => e.at), ...at]), { padding: { top: 90, right: 90, bottom: 110, left: 60 }, maxZoom: 13.5, duration: 700 }); } }
    catch { setTrial({ at, cut: [], one: [], state: "error" }); }
  };
  const trialMarks = useMemo(() => (prep && trial?.at.length ? { at: null, label: "", rings: [], reports: [], roads: trial.at.map((at, k): Road => ({ id: `d${k}`, at, name: "deneme", closed: true })) } : null), [prep, trial]);
  const others = useMemo(() => (desk ? NO_RING : incidents.filter((i) => !i.closed && i.id !== incident?.id).map((i): LonLat => [i.lon, i.lat])), [incidents, incident, desk]);

  /** Olayın harita kutusu. Deprem merkezi çok uzaksa kutuya girmez: ilçe okunmaz olur. */
  const frame = (i: Incident): [LonLat, LonLat] => {
    if (i.hazard === "wildfire") return fireBounds({ shape: shapeOf(i), wind: i.wind }, front.map((n) => n.at));
    if (i.shore?.state === "warning") { const l = shoreOf(info!, i.district, 1).slice(0, 8); if (l.length) return boundsOf(l.flatMap((p) => (p.high ? [p.at, p.high.at] : [p.at]))); }
    const at = front.map((n) => n.at).concat(i.reports.filter((r) => r.kind !== "ok").flatMap((r) => r.ring ?? [r.at])), mid = at[0] ?? [i.lon, i.lat];
    if (!i.quake && at.length) return boundsOf(at);
    return boundsOf(at.concat(kmBearing(mid, [i.lon, i.lat]).km <= 45 || !at.length ? [[i.lon, i.lat]] : []));
  };
  // yan panel büyüyüp küçülünce harita önce yeni ölçüsünü alır, sonra sığdırılır
  const wide = useRef(false);
  useEffect(() => {
    if (!map || wide.current === asking) return;
    wide.current = asking; map.resize();
    if (asking || phase === "list") map.fitBounds(MUGLA, { padding: 14, duration: 500 });
  }, [map, asking, phase]);
  // açılıştaki örnek: Fethiye'ye yaklaşır, adımlar sırayla görünür
  const intro = phase === "intro";
  useEffect(() => { if (map && intro) map.fitBounds(SCENE_BOX, { padding: { top: 56, right: 50, bottom: 84, left: 40 }, duration: 900 }); }, [map, intro]);
  useEffect(() => {
    if (!map || !intro || still || scene === SCENES.length - 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setTimeout(() => setScene(scene + 1), 5000);
    return () => clearTimeout(t);
  }, [map, intro, still, scene]);
  const leaveIntro = (next: Phase) => { try { localStorage.setItem(INTRO, "1"); } catch { /* depolama kapalıysa yeniden görünür */ } setPhase(next); };
  // telefon girişi açıkken üst çubukta görünür kalır
  const [door, setDoor] = useState<PhoneDoor | null>(null), [phones, setPhones] = useState(false);
  useEffect(() => { const ask = () => { void phoneApi.get().then(setDoor).catch(() => null); void deptApi.list().then(setDepts).catch(() => null); }; ask(); const t = setInterval(ask, phones ? 3000 : 15000); return () => clearInterval(t); }, [phones]);
  const toIncident = () => { if (map && incident) map.fitBounds(frame(incident), { maxZoom: 14, padding: desk ? { top: 90, right: 90, bottom: 90, left: 60 } : { top: 56, right: 48, bottom: 72, left: 24 }, duration: 700 }); };
  useEffect(() => {
    if (!map || !incident) return;
    setFound(null);
    if (resume.current) { const [x, y, z] = resume.current; resume.current = null; map.jumpTo({ center: [x, y], zoom: z }); } else toIncident();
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

  const popAt = (x: number, y: number): PopAt => ({ x, y, w: map!.getContainer().clientWidth, h: map!.getContainer().clientHeight });
  /** İşareti koyar. `held`: basılı tutularak seçildi, sonunda işaretin kartı açılır. */
  const putMark = async (kind: Mark, { at: p, zoom, water, x, y }: Pick, held: boolean) => {
    setPop(null);
    if (!inside(info!.province, p)) { setHint("Burası Muğla sınırı dışında."); return; }
    if (zoom < PICK_ZOOM) { setHint(held ? "Yakınlaştırdım. Şimdi tam yerine yeniden basılı tutun." : "Yakınlaştırdım. Şimdi tam yerine dokunun."); map?.easeTo({ center: p, zoom: 13, duration: 600 }); return; }
    if (water && kind !== "trapped") { setHint("Burası su. Karadaki yerine dokunun."); return; }
    if (busy) return;
    const r: Report = { id: `b${Date.now().toString(36)}`, at: p, place: `${nearest(info!, p)?.n[0]} yakını`, kind, open: true };
    if (!await update({ kind: "report", report: r })) { if (held) setHint("Kayıt yapılamadı, yeniden deneyin."); return; }
    if (held) { setHint(null); setPop({ at: popAt(x, y), ids: [r.id] }); }
    else { setLast(r); setHint(`İşaretlendi: ${KIND[kind].toLocaleLowerCase("tr")}, ${r.place}. Başka varsa ona da dokunun.`); }
  };
  const roadAt = (r: NonNullable<Pick["road"]>): Road => ({ id: `y${Date.now().toString(36)}`, at: r.at, name: r.name ?? `${nearest(info!, r.at)?.n[0]} yakınındaki yol`, closed: true });
  const canHold = !tool && (phase === "open" ? !!incident && !incident.closed && !busy : phase === "list");
  const onHold = (p: Pick) => setPop({ at: popAt(p.x, p.y), pick: p });
  /** Basılı tutulan yerde seçilebilecekler. */
  const choicesAt = (p: Pick): [MarkKey, string, () => void][] => {
    if (!incident) return [["fire", "Yangın bildir", () => { setPop(null); firePlace(p); }]];
    const hood = flood && p.zoom >= 10 ? hoodAt(info!, checks as FloodCheck[], p.at) : null;
    return [
      ...(hood ? [["flooded", `Su basan mahalle: ${hood.n.name}`, () => { setPop(null); void update({ kind: "report", report: { id: hood.id, at: hood.n.at, place: hood.n.name, kind: "flooded", open: true } }).then((ok) => { if (ok) setHint(`${hood.n.name} işaretlendi.`); }); }] as [MarkKey, string, () => void]] : []),
      ...TOOLS[incident.hazard].flatMap(([t, k, label]): [MarkKey, string, () => void][] => (isMark(t) && (!p.water || t === "trapped") ? [[k as MarkKey, label, () => void putMark(t, p, true)]] : [])),
      ...(p.road ? [["road", `Kapalı yol${p.road.name ? `: ${p.road.name}` : ""}`, () => { const r = roadAt(p.road!); setPop(null); void update({ kind: "road", road: r }).then((ok) => { if (ok) setPop({ at: popAt(p.x, p.y), ids: [r.id] }); }); }] as [MarkKey, string, () => void]] : [])];
  };
  /** Yangının yeri: Muğla içinde, karada ve yeterince yakından seçilir. */
  const firePlace = ({ at: p, zoom, loaded, water }: Pick) => {
    if (!inside(info!.province, p)) { setHint("Burası Muğla sınırı dışında. İl içinde bir yere dokunun."); setPhase("placing"); return; }
    if (zoom < PICK_ZOOM) { setHint("Yakınlaştırdım. Şimdi tam yerine dokunun."); setPhase("placing"); map?.easeTo({ center: p, zoom: 12.5, duration: 600 }); return; }
    if (water) { setHint("Burası su. Yangının karadaki yerine dokunun."); setPhase("placing"); return; }
    setHint(loaded ? null : "Su haritası yüklenmedi: noktanın karada olduğunu kontrol edin."); setDraft(p); setPhase("confirm");
  };
  /** Dokunulan yerdeki katman işaretleri: tekse kartı, çoksa adları sıralanır. */
  const src = { info: info!, details, areas: safe, single: single?.places ?? [] };
  const openSites = ({ x, y, zoom }: Pick) => {
    const px = (q: LonLat) => map!.project(q), on: LayerKey[] = [...facilities, ...(drawn.length && zoom >= 9 && (!incident || desk || areaPick) ? ["areas" as const] : []), ...(layers.single ? ["single" as const] : [])];
    const hit = closeTo(on.flatMap((k) => siteAt(src, k)), px, x, y, zoom < 11 ? 11 : 17);
    setPop(hit.length ? { at: popAt(x, y), sites: sitesOf(src, hit.slice(0, 8)), more: Math.max(0, hit.length - 8) } : null);
  };
  /** Listeden seçilen yer: harita oraya gider, durunca kartı açılır. */
  const goSite = (s: Site) => {
    if (!map) return;
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    setPop(null); setFound(null); setPick((p) => ({ ...p, [s.key]: true }));
    map.flyTo({ center: s.at, zoom: Math.max(map.getZoom(), 15), offset: [w > 900 ? 130 : 0, -h * 0.2], duration: 900 });
    void map.once("moveend", () => { const { x, y } = map.project(s.at); setPop({ at: popAt(x, y), sites: [s], more: 0 }); });
  };
  const onPick = useCallback((pick: Pick) => {
    const { at: p, zoom, loaded, road, x, y } = pick;
    if (!tool && phase === "open" && incident) {
      // işarete dokunuldu: toplu etikette yakındakilerin hepsi sıralanır
      const px = (q: LonLat) => map!.project(q), all = [...incident.reports.filter((r) => r.kind !== "ok"), ...incident.roads.filter((r) => r.closed)];
      const hit = closeTo(all, px, x, y, 30), l = hit.length || !pick.mark ? hit : closeTo(all, px, x, y, 75);
      if (l.length) setPop({ at: popAt(x, y), ids: l.slice(0, 6).map((r) => r.id) }); else openSites(pick);
      return;
    }
    if (!tool && info && (phase === "list" || phase === "ready")) { openSites(pick); return; }
    if (tool === "wet" && !ring.length) { setHint("Dokunup bırakmayın: basılı tutarak suyun çevresini dolaşın."); return; }
    if (tool === "ring" || tool === "wet") { setRings((r) => (r.at(-1)!.length < 200 ? [...r, insertPoint(r.at(-1)!, p)] : r)); setHint(null); return; }
    if (tool === "road") {
      if (!road) { setHint(loaded ? "Burada yol yok. Yakınlaştırıp yolun üstüne dokunun." : "Yol haritası yüklenmedi, yol seçilemiyor. Birkaç saniye sonra yeniden dokunun."); return; }
      if (!busy) void addRoad(roadAt(road));
      return;
    }
    if (tool === "try") { if (!road) { setHint(loaded ? "Burada yol yok. Yakınlaştırıp yolun üstüne dokunun." : "Yol haritası yükleniyor. Birkaç saniye sonra yeniden dokunun."); return; } setTool(null); setHint(null); void tryRoads([...(trial?.at ?? []), road.at].slice(-10)); return; }
    if (tool === "water" || tool === "area") { setSpot(p); return; }
    if (tool === "hood") {
      if (zoom < 10) { setHint("Yakınlaştırdım. Şimdi mahalleye dokunun."); map?.easeTo({ center: p, zoom: 12, duration: 600 }); return; }
      const c = hoodAt(info!, checks as FloodCheck[], p);
      if (!c) { setHint("Burada kayıtlı mahalle yok. Bunun yerine \"Su alanı çiz\" düğmesini kullanın."); return; }
      const on = c.reports.some((r) => r.id === c.id && r.kind === "flooded");
      if (!busy) void update({ kind: "report", report: { id: c.id, at: c.n.at, place: c.n.name, kind: "flooded", open: !on } }).then((ok) => { if (ok) setHint(on ? `${c.n.name} işareti kaldırıldı.` : `${c.n.name} işaretlendi. Başka mahalle varsa ona da dokunun.`); });
      return;
    }
    if (isMark(tool)) { void putMark(tool, pick, false); return; }
    if (phase === "epicentre") { setQuakeDraft((d) => ({ ...d, mode: "manual", lon: p[0].toFixed(3), lat: p[1].toFixed(3) })); setPhase(current == null ? "quake" : "open"); if (current != null) setEditQuake(true); return; }
    if (phase === "placing" && info) firePlace(pick);
  }, [phase, info, map, tool, busy, incident, ring, checks, trial, facilities, drawn, details, single, layers.single]); // eslint-disable-line react-hooks/exhaustive-deps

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
    setCurrent(i.id); setPick({}); setParent(null); setEditQuake(false); setItems(itemsOf(i.hazard !== "wildfire" ? [] : proposeTasks(info!, i, nearby(info!, i, i.wind), null, null, areas), i)); setDirty(false); setError(null); setTool(null); setSpot(null); setRings([]); setTab("durum"); setSendTo(null); setPhase("open");
  };
  // kaldığı yerden sürdürme: bir kez, harita hazır olunca
  const resumed = useRef(false);
  useEffect(() => {
    if (!map || !info || resumed.current) return;
    resumed.current = true;
    if (!left || phase !== "list") return;
    const i = incidents.find((x) => x.id === left.id);
    if (i) { show(i); setTab(left.tab); resume.current = left.view; } else if (left.view) map.jumpTo({ center: [left.view[0], left.view[1]], zoom: left.view[2] });
    setPick(left.pick);
  }, [map, info]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!map || !resumed.current || (phase !== "list" && phase !== "open")) return;
    const save = () => { const c = map.getCenter(); keep(DESK, { id: phase === "open" ? current : null, tab, pick, view: [c.lng, c.lat, map.getZoom()] } satisfies Left); };
    save(); map.on("moveend", save);
    return () => { map.off("moveend", save); };
  }, [map, phase, current, tab, pick]);
  const toList = () => { if (incident?.drill && !incident.closed && !incident.drill.paused) void save(() => api.add(incident.id, { kind: "drill", drill: "pause" }));  // listeye dönünce saat durur
    setTool(null); setPick({}); setParent(null); setEditQuake(false); setSpot(null); setRings([]); setPhase("list"); setCurrent(null); setDraft(null); setHint(null); setError(null); map?.fitBounds(MUGLA, { duration: 600 }); };
  const start = async (startedAt: string, wind: WindIn) => {
    const r = await save(() => api.open({ mode: "drill", lon: draft![0], lat: draft![1], started_at: new Date(startedAt).toISOString(), wind, ...(parent != null && { parent }) }));
    if (r) show(r);
  };
  const startQuake = async (quake: QuakeIn | null, at: string | null) => {
    if (editQuake) { if (quake && await update({ kind: "quake", quake })) setEditQuake(false); return; }
    const { district } = quakeDraft, [lon, lat] = centreOf(info!, district);  // büyüklük bilinmiyorsa kaydın yeri ilçe merkezidir
    const r = await save(async () => { const o = await api.open({ hazard: "earthquake", mode: "drill", started_at: at ?? new Date().toISOString(), district, ...(quake ? { quake } : { lon, lat }) }); return quakeDraft.tsunami ? api.add(o.id, { kind: "shore", shore: "warning" }) : o; });
    if (r) show(r);
  };
  const openReady = () => {
    view3d(false); setTool(null); setSpot(null); setError(null); setFound(null); setShowSingle(false); setPick({}); setTrial(null); setCoastOpen(false); setGroundOpen(false); setPhase("ready"); if (map) foldSources(map);
    const [x, y] = centreOf(info!, READY.district);
    map?.fitBounds(boundsOf([...farPlaces(info!).slice(0, 8).map((f) => f.at), [x, y]]), { padding: 70, duration: 700 }); window.scrollTo({ top: 0 });
  };
  const newQuake = (tsunami = false) => { view3d(false); setTool(null); setSpot(null); setError(null); setShowSingle(false); setQuakeDraft({ ...NEW_QUAKE, tsunami }); setPhase("quake"); };
  const startFlood = async (district: string, at: LonLat) => { const r = await save(() => api.open({ hazard: "flood", mode: "drill", started_at: new Date().toISOString(), district, lon: at[0], lat: at[1] })); if (r) show(r); };
  const startDrill = async (k: DrillKey) => { const r = await save(() => api.drill(k)); if (r) show(r); };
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
    setSpot(null); setLast(null);
    if (t === "water" || t === "area" || t === "try" || !incident) { if (t) view3d(false); setTool(t); setHint(null); setError(null); window.scrollTo({ top: 0 }); return; }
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
  const close = async () => { if (await save(() => api.add(incident!.id, { kind: "close" })) && !incident!.drill) toList(); };
  // çıktı her zaman açık tema ve çizim haritasıyla basılır: koyu harita ve uydu görüntüsü kâğıtta okunmaz
  const print = () => {
    if (!map) return;
    const back = theme, wasSat = sat;
    setFound(null); setRoute(null); view3d(false);
    let done = false;
    // formdaki resim 108x58 mm'ye kırpılır: kesilen kenar kadar ek boşluk bırakılır
    const { clientWidth: w, clientHeight: h } = map.getContainer(), pad = desk ? 50 : 30, cutX = Math.max(0, (w - (h * 108) / 58) / 2), cutY = Math.max(0, (h - (w * 58) / 108) / 2);
    map.fitBounds(frame(incident!), { padding: { left: pad + cutX, right: pad + cutX, top: pad + cutY, bottom: pad + cutY }, maxZoom: 14, duration: 0 });
    const go = () => {
      if (done) return;
      done = true;
      setShot(map.getCanvas().toDataURL("image/jpeg", 0.85));
      setTimeout(() => { fitSheet(); window.print(); setTheme(back); showSat(wasSat); }, 150);
    };
    const ready = () => { if (map.getContainer().dataset.theme === "light") { map.once("idle", go); map.triggerRepaint(); } else if (!done) setTimeout(ready, 50); };
    setTheme("light"); showSat(false);
    ready();
    setTimeout(go, 8000);  // harita karoları gelmezse çıktı yine alınır
  };

  if (error === "load") return <main className="pmsg"><p>Harita veya kayıtlar yüklenemedi. Sayfayı yenileyin; sürerse sunucunun açık olduğunu kontrol edin.</p></main>;
  if (!info) return <main className="pmsg"><p>Harita yükleniyor…</p></main>;
  const warnedAt = (at: LonLat) => warned && onCoast(at), spots = front.concat(near.filter((n) => !n.downwind)).map(({ name, at }) => ({ name, at }));
  const send = (s: Send) => { setPop(null); if (tool) startTool(null); setSendTo(s); setTab("ekip"); };
  const crew: Crew | null = incident && { incident, depts, jobs, busy, record: update, low: warnedAt, spots: spots.filter((s, k) => spots.findIndex((x) => x.name === s.name) === k).sort((x, y) => Number(warnedAt(x.at)) - Number(warnedAt(y.at))) };   // uyarıda alçak kıyı sona
  const count = incident && countsOf(incident, items, now), told = local.filter((c) => c.state !== "none").length;
  const tiles: Tile[] = !incident || !count ? [] : [
    { key: "gorev", big: incident.plan ? `${count.done}/${count.tasks}` : String(count.tasks), text: incident.plan ? "görev bitti" : "görev önerildi", sub: incident.plan ? undefined : "onay bekliyor", go: () => setTab("gorev") },
    { key: "ekip", big: String(count.own), text: "iş birimlerde", sub: count.waiting ? `${count.waiting} iş yanıt bekliyor` : undefined, go: () => setTab("ekip") },
    { key: "dis", big: String(count.asked), text: "dış istek yanıt bekliyor", sub: count.coming ? `${count.coming} yolda veya yerinde` : undefined, go: () => setTab("ekip") },
    { key: "yer", ...(desk ? { big: `${told}/${local.length}`, text: "yerden bilgi var" } : { big: String(near.filter((n) => n.downwind && n.km <= RINGS_KM[2]).length), text: "yerleşim rüzgâr yönünde", sub: `${RINGS_KM[2]} km içinde` }), go: () => document.getElementById("sira")?.scrollIntoView({ behavior: "smooth", block: "start" }) }];
  const inbox = incident && <Inbox incident={incident} busy={busy} record={update} onSend={send} go={(p) => map?.flyTo({ center: p, zoom: 14.5, duration: 800 })} show={([lon, lat], name) => { setFound({ name, kind: "", area: null, lon, lat }); map?.flyTo({ center: [lon, lat], zoom: 15, duration: 800 }); }} />, fresh = incident ? unseen(incident) : 0;
  const board = over ? <DrillCard incident={incident!} busy={saving} again={() => startDrill(incident!.drill!.scenario)} /> : incident && !incident.closed && <><Summary tiles={tiles} alerts={alertsOf(incident, items, roads, now, (p) => { const s = spots.find((x) => x.name === p); return !!s && warnedAt(s.at); }, (p) => spots.find((x) => x.name === p)?.at)} onSend={send} onTab={setTab} />{inbox}</>;
  const marks = incident && <ReportMarks incident={incident} busy={busy} record={update} reopen={(id) => addRoad({ ...incident.roads.find((r) => r.id === id)!, closed: false })} clearRing={() => void update({ kind: "perimeter", ring: null })} onFire={desk ? fireFrom : null} go={(p) => map?.flyTo({ center: p, zoom: 15, duration: 800 })} />;

  const quakeForm = (phase === "quake" || (phase === "epicentre" && current == null) || (editQuake && phase === "open")) && <QuakeForm info={info} draft={quakeDraft} set={setQuakeDraft} stage={!editQuake ? "new" : incident?.quake ? "fix" : "add"} busy={busy} failed={error === "save"} onPick={() => { setEditQuake(false); setPhase("epicentre"); window.scrollTo({ top: 0 }); }} onStart={startQuake} onCancel={() => { if (editQuake) setEditQuake(false); else toList(); }} />;
  const form = phase === "confirm" && draft ? <Confirm where={describe(info, draft)} note={hint} air={here} busy={busy} failed={error === "save"} onStart={start} onCancel={() => { const p = incidents.find((i) => i.id === parent); if (p) show(p); else toList(); }} />
    : quakeForm || (phase === "drill" && <DrillForm busy={busy} failed={error === "save"} onStart={startDrill} onCancel={toList} />) || (phase === "flood" && <FloodForm info={info} district={floodDistrict} setDistrict={setFloodDistrict} busy={busy} failed={error === "save"} onStart={startFlood} onCancel={toList} />);

  const bar = !!incident && !incident.closed && !form && !asking && tool !== "water" && tool !== "area", drawing = rings.length > (tool === "ring" ? 1 : 0);
  const seen = pop && "ids" in pop && incident ? { reports: incident.reports.filter((r) => pop.ids.includes(r.id)), roads: incident.roads.filter((r) => r.closed && pop.ids.includes(r.id)) } : null;
  return (
    <div className="pilot" data-mode={incident || form ? "drill" : "none"}>
      <header className="ptop">
        <div className="ptop__name"><strong>72 Saat</strong><span>Muğla</span></div>
        <span className="pproto">Prototip</span>
        {(incident || form) && <p className="pmode">TATBİKAT: gerçek olay değil</p>}
        <div className="ptop__end">
          {door?.open && <button className="pbtn pdoor" onClick={() => setPhones(true)}>Telefonlara açık{door.phones ? ` (${door.phones})` : ""}</button>}
          {phase === "list" && <button className="pbtn pbtn--quiet" onClick={() => { view3d(false); startTool(null); setStill(false); setScene(0); setPhase("intro"); }}>Nasıl çalışır?</button>}
          <button className="pbtn pbtn--quiet" onClick={() => { const t = theme === "dark" ? "light" : "dark"; setTheme(t); keep(THEME, t); }}>{theme === "dark" ? "Açık tema" : "Koyu tema"}</button>
          <button className="pbtn pbtn--quiet" onClick={() => setSources(true)}>Veri ve kaynaklar</button>
        </div>
      </header>
      {incident?.drill && !incident.closed && <DrillBar key={incident.id} incident={incident} busy={saving} onNews={(r) => setIncidents((v) => newer(v, r))}
        onClock={(k) => void save(() => api.add(incident.id, { kind: "drill", drill: k }))} onEnd={() => void close()} go={(p) => map?.flyTo({ center: p, zoom: 13.5, duration: 800 })} />}
      <div className="pa" data-asking={asking || undefined} data-intro={intro || undefined}>
        <div data-bar={bar || undefined} className={phase === "placing" || phase === "epicentre" || tool ? "pmapwrap pmapwrap--placing" : "pmapwrap"}>
          <PilotMap theme={theme} info={info} focus={focus} sat={sat} showLand={layers.land} shade={layers.shade} low={lowOn} people={layers.people} ground={groundOn} coast={coastOn} holes={prep && groundOn} facilities={facilities} fire={fire} others={prep || asking ? NO_RING : others} ahead={intro ? SCENES[scene].ahead : prep ? gaps : front} relief={relief} exits={exits} route={route} own={desk ? NO_WATER : own} shock={intro ? SCENES[scene].shock : trialMarks ?? shock} areas={!intro && (!incident || desk || areaPick) ? shown : NO_AREAS} pin={intro ? SCENES[scene].pin : spot ? { name: tool === "area" ? "Yeni toplanma alanı" : "Yeni su noktası", at: spot } : spotted ?? pin} wet={wet} lasso={tool === "wet" && !ring.length} onLasso={(r) => { if (crosses(r)) setHint("Çizgi kendini kesti. Yeniden çizin."); else { setRings([r]); setHint(null); } }} draft={ring} onRing={(r) => { setRings((v) => [...v, r]); setHint(crosses(r) ? "Çizgi kendini kesiyor. Noktayı başka yere çekin." : null); }} onPick={onPick} onHold={canHold ? onHold : undefined} onReady={setMap} />
          <div className="prose" hidden={intro}><div ref={rose}><Compass to={incident && hasDir(incident.wind) ? incident.wind.from_deg + 180 : null} size={84} /></div>
            {phase !== "placing" && !tool && <div className="p3d">
              <button type="button" aria-pressed={relief} aria-label={relief ? "Düz haritaya dön" : "Araziyi 3 boyutlu göster"} onClick={() => view3d(!relief)}>{relief ? "2D" : "3D"}</button>
              {relief && <><button type="button" aria-label="Haritayı sola çevir" onClick={() => map?.easeTo({ bearing: map.getBearing() - 45, duration: 500 })}>↺</button><button type="button" aria-label="Haritayı sağa çevir" onClick={() => map?.easeTo({ bearing: map.getBearing() + 45, duration: 500 })}>↻</button></>}
            </div>}</div>
          <div className="pleft">
            {!tool && !form && !intro && <><Search onClear={() => setFound(null)} center={() => { const p = map?.getCenter(); return p ? [p.lng, p.lat] : null; }} onGo={(h) => { setFound(h); map?.flyTo({ center: [h.lon, h.lat], zoom: zoomFor(h), duration: 900 }); }} />
              <Saved suggest={found} view={() => map && { at: [map.getCenter().lng, map.getCenter().lat], zoom: Math.round(map.getZoom() * 10) / 10 }} back={incident ? toIncident : null}
                onHome={() => { setFound(null); map?.fitBounds(MUGLA, { duration: 700 }); }} onGo={(p) => { setFound(null); map?.flyTo({ center: [p.lon, p.lat], zoom: p.zoom, duration: 900 }); }} /></>}
            {!asking && <Layers on={layers} set={(k: LayerKey, v) => setPick((p) => ({ ...p, [k]: v }))} sat={sat} setSat={setSat} lost={satLost} theme={theme} sources={() => setSources(true)}
              count={(k) => (info ? siteCount(src, k) : 0)} rows={(k) => sitesOf(src, siteAt(src, k), fire?.point)} go={goSite} district={focus} />}
          </div>
          {intro && <p className="pintro__tag">Örnek gösterim, gerçek olay değil</p>}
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
          {tool === "try" && <div className="pplace" role="status"><p><strong>Kapandığını düşündüğünüz yola dokunun.</strong> {hint ?? "Kayıt açılmaz, yalnız denemedir."}</p><button className="pbtn" onClick={() => startTool(null)}>Vazgeç</button></div>}
          {isMark(tool) && <div className="pplace" role="status"><p><strong>{MARK_ASK[tool]}</strong> {error === "save" ? "Kayıt yapılamadı, yeniden deneyin." : hint ?? "Yaklaşık yer yeterli."}</p>
            {last && <><button className="pbtn" disabled={busy} onClick={() => { void update({ kind: "report", report: { id: last.id, at: last.at, place: last.place, kind: last.kind, open: false } }); setLast(null); setHint("Son işaret geri alındı."); }}>Geri al</button><button className="pbtn" onClick={() => send(sendOf(last)!)}>Birime ilet</button></>}
            <button className="pbtn pbtn--main" onClick={() => startTool(null)}>Bitti</button></div>}
          {!tool && hint && (phase === "open" || hint === SAT_LOST) && !form && !intro && phase !== "placing" && <div className="pplace" role="status"><p>{hint}</p></div>}
          {pop && "pick" in pop && <HereMenu at={pop.at} choices={choicesAt(pop.pick)} close={() => setPop(null)} />}
          {pop && "sites" in pop && <SiteCard key={pop.sites.map((s) => s.at).join()} at={pop.at} sites={pop.sites} more={pop.more} close={() => setPop(null)} zoomIn={() => { const c = pop.sites[0].at; setPop(null); map?.flyTo({ center: c, zoom: Math.min(17, map.getZoom() + 2), duration: 700 }); }} />}
          {seen && incident && seen.reports.length + seen.roads.length > 0 && <MarkCard at={pop!.at} {...seen} incident={incident} busy={busy} send={send} close={() => setPop(null)} onFire={desk ? fireFrom : null}
            remove={(r) => void update({ kind: "report", report: { id: r.id, at: r.at, place: r.place, kind: r.kind, open: false } })} reopen={(r) => void addRoad({ ...r, closed: false })} />}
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
          <div className="pfoot">{bar && <MarkBar hazard={incident!.hazard} tool={tool} busy={saving} locked={drawing} start={startTool} />}
          {incident?.hazard === "earthquake" && !tool && <QuakeLegend incident={incident} areas={showAreas} ground={groundOn} coast={coastOn} />}
          {prep && !tool && <div className="psteps" aria-label="Harita açıklaması"><span className="pkey"><i className="pkey__far">1</i>Alana uzak yer</span><GroundKeys areas={showAreas} ground={groundOn} holes={groundOn} coast={coastOn} />{layers.people && <PeopleKeys />}{layers.heli && <HeliKeys />}</div>}
          {!prep && !tool && (layers.people || layers.heli) && <div className="psteps" aria-label="Katman açıklaması">{layers.people && <PeopleKeys />}{layers.heli && <HeliKeys />}</div>}
          {flood && !tool && phase === "open" && <FloodLegend low={lowOn} incident={incident!} />}
          {incident && !desk && !tool && <Legend theme={theme} wind={incident.wind} exit={!!exits?.risk.length} />}</div>
        </div>
        <aside className="pside">
          {intro ? <Intro scene={scene} setScene={(n) => { setStill(true); setScene(n); }} onDrill={() => leaveIntro("drill")} onDesk={() => leaveIntro("list")} /> : form || (incident ? <>
            <button className="plink pback" onClick={toList}>← Olay listesi</button>
            {incident.closed && !incident.drill && <p className="pwarn">Bu olay kapandı, değiştirilemez.</p>}
            <nav className="ptabs" aria-label="Olay bölümleri">{([["durum", `Durum${fresh ? ` (${fresh} yeni)` : ""}`], ["gorev", `Görevler${items.length ? ` (${items.filter((t) => t.state === "ok").length})` : ""}`], ["ekip", `Birimler${incident.units.some(active) ? ` (${incident.units.filter(active).length})` : ""}`], ["kayit", "Kayıtlar"]] as [Tab, string][]).map(([k, t]) =>
              <button key={k} aria-current={tab === k ? "page" : undefined} onClick={() => { setSendTo(null); setTab(k); }}>{t}</button>)}</nav>
            {incident.parent != null && incidents.some((i) => i.id === incident.parent) && <p>Bu yangın bir depremin ardından çıktı. <button className="plink" onClick={() => show(incidents.find((i) => i.id === incident.parent)!)}>Deprem kaydını aç</button></p>}
            {tab === "durum" && desk && <>{incident.drill && board /* tatbikatta acil liste ve karne en üstte */}{over && inbox}{flood ? <FloodStatus key={incident.id} incident={incident} checks={local as FloodCheck[]} all={checks as FloodCheck[]} busy={busy} record={update} top={<>{!incident.drill && board}{marks}</>} /> : <QuakeStatus key={incident.id} info={info} incident={incident} checks={local} others={checks} own={areas} areas={safe} roads={roads} busy={busy} record={update} board={!incident.drill && board} marks={marks} onEdit={() => { setQuakeDraft(draftOf(incident)); setEditQuake(true); }} go={(p, zoom = 15) => { map?.flyTo({ center: p, zoom, duration: 800 }); }} />}
              {error === "save" && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
              {incidents.some((i) => i.parent === incident.id) && <section><h2>Bu depreme bağlı yangınlar</h2><ul className="pinc">{incidents.filter((i) => i.parent === incident.id).map((i) => <li key={i.id}><button onClick={() => show(i)}><strong>{describe(info, [i.lon, i.lat])}</strong><span>{i.closed ? "kapandı" : "açık"}</span></button></li>)}</ul></section>}
              <QuakeRoads info={info} roads={roads} failed={access?.key === roadKey && !access.data} district={incident.district} />
              <Areas info={info} list={areas} set={setAreas} district={incident.district} add={incident.closed ? null : () => startTool("area")} go={(p) => map?.flyTo({ center: p, zoom: 15, duration: 800 })} /></>}
            {tab === "durum" && !desk && <><Status key={incident.id} info={info} incident={incident} near={near} front={front} air={here} changeWind={changeWind} busy={busy} top={board} />
              {marks}
              <Exits info={info} roads={roads} failed={access?.key === roadKey && !access.data} near={near} />
              <WaysOut supply={supply} near={near} wind={hasDir(incident.wind)} route={route} setRoute={showRoute} />
              <WaterBox info={info} supply={supply} failed={supplies?.key === supplyKey && !supplies.data} route={route} setRoute={showRoute} add={incident.closed ? null : () => startTool("water")} />
              <Places list={near} /></>}
            {tab === "gorev" && <Changes list={changes} apply={applyThese} />}
            {tab === "gorev" && <TaskBoard incident={incident} items={items} dirty={dirty} busy={busy} edit={edit} add={(t) => { setItems((v) => [...v, t]); setDirty(true); }} record={update} crew={crew!} />}
            {tab === "ekip" && <TeamBoard key={incident.id} incident={incident} items={items} crew={crew!} send={sendTo} setSend={setSendTo} edit={() => setTeamList(true)} />}
            {tab === "kayit" && <><Log incident={incident} />{!incident.closed && <button className="pbtn" disabled={busy} onClick={close}>Olayı kapat</button>}</>}
            {tab === "durum" && !incident.plan && !incident.closed ? <div className="papprove">{error === "save" && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}<button className="pbtn pbtn--main" onClick={() => setTab("gorev")}>Yapılacak görevlere geç</button></div>
              : <Approve incident={incident} count={items.filter((t) => t.state === "ok").length} dirty={dirty} busy={busy} failed={error === "save"} approve={approve} print={print} ready={ready} changes={changes.length} look={tab === "gorev" ? null : () => setTab("gorev")} />}
          </> : prep ? <ReadyScreen info={info} gaps={gapList} necks={necks} states={gapStates} setStates={setGapStates} trial={trial} startTrial={() => startTool(tool === "try" ? null : "try")} tryAt={(p) => void tryRoads([p])} clearTrial={() => setTrial(null)} trying={tool === "try"} onPrint={() => { fitSheet(); window.print(); }} areas={areas} setAreas={setAreas} go={(p, zoom = 15) => map?.flyTo({ center: p, zoom, duration: 800 })} add={() => startTool("area")} onQuake={() => newQuake()} onBack={() => { setTrial(null); toList(); }} showCoast={setCoastOpen} showGround={setGroundOpen} />
          : <List onPhones={() => setPhones(true)} onDrill={() => { view3d(false); setTool(null); setSpot(null); setError(null); setShowSingle(false); setPhase("drill"); }} told={depts.filter((d) => d.ready != null).length} onDepts={() => setTeamList(true)} onReady={openReady} info={info} areas={areas} setAreas={setAreas} onArea={() => startTool("area")} go={(p) => map?.flyTo({ center: p, zoom: 15, duration: 900 })} onFlood={() => { view3d(false); setTool(null); setSpot(null); setError(null); setShowSingle(false); setPhase("flood"); }} onQuake={newQuake} own={own} setOwn={setOwn} onWater={() => startTool("water")} onOwn={(w) => map?.flyTo({ center: [w.lon, w.lat], zoom: 15, duration: 900 })} single={single} showSingle={showSingle} setShowSingle={setShowSingle} onPlace={(e) => map?.flyTo({ center: e.at, zoom: 12, duration: 900 })} incidents={incidents} onClose={closeFromList} busy={busy} failed={error === "save"} placing={phase === "placing"} onStart={() => { view3d(false); setTool(null); setSpot(null); setHint(null); setPhase("placing"); window.scrollTo({ top: 0 }); }} onOpen={show} />)}
        </aside>
      </div>
      {teamList && <DeptsDialog depts={depts} set={setDepts} jobs={jobs} onClose={() => setTeamList(false)} />}
      {phones && <PhonesDialog door={door} set={setDoor} onClose={() => setPhones(false)} />}
      {sources && <Sources info={info} onClose={() => setSources(false)} />}
      {flood && <FloodSheet info={info} incident={incident} all={checks as FloodCheck[]} roads={roads} areas={areas} shot={shot} low={lowOn} />}
      {prep && <ReadySheet info={info} gaps={gapList} necks={necks ?? []} states={gapStates} />}
      {incident?.hazard === "earthquake" && <QuakeSheet info={info} incident={incident} all={checks} roads={roads} areas={areas} shot={shot} />}
      {incident && !desk && <Sheet info={info} incident={incident} near={near} roads={roads} supply={supply} forecast={here?.data ?? null} shot={shot} sat={sat} />}
    </div>
  );
}

function List({ onPhones, onDrill, told, onDepts, onReady, onClose, busy, failed, areas, setAreas, onArea, go, onQuake, onFlood, info, incidents, placing, onStart, onOpen, single, showSingle, setShowSingle, onPlace, own, setOwn, onWater, onOwn }: { onPhones: () => void; onDrill: () => void; told: number; onDepts: () => void; onReady: () => void; onClose: (id: number) => Promise<unknown>; busy: boolean; failed: boolean; areas: OwnArea[]; setAreas: (l: OwnArea[]) => void; onArea: () => void; go: (p: LonLat) => void; onQuake: (tsunami?: boolean) => void; onFlood: () => void; own: OwnWater[]; setOwn: (l: OwnWater[]) => void; onWater: () => void; onOwn: (w: OwnWater) => void; single: Access | null; showSingle: boolean; setShowSingle: (v: boolean) => void; onPlace: (e: Exit) => void; info: MapInfo; incidents: Incident[]; placing: boolean; onStart: () => void; onOpen: (i: Incident) => void }) {
  const open = incidents.filter((i) => !i.closed), past = incidents.filter((i) => i.closed);
  const [ask, setAsk] = useState<number | null>(null);   // kapatılması sorulan olay
  const row = (i: Incident) => <li key={i.id} className={i.closed ? undefined : "pinc__open"}><button onClick={() => onOpen(i)}><strong>{i.drill ? `Zamana karşı tatbikat: ${i.drill.title}` : i.hazard === "flood" ? `Sel ve heyelan, ${i.district}` : i.hazard === "earthquake" && !i.quake ? `Deprem, ${i.district} (büyüklüğü bilinmiyor)${i.shore?.state === "warning" ? ", tsunami uyarısı var" : ""}` : `${i.quake ? `${magText(i.quake)}, ` : ""}${describe(info, [i.lon, i.lat])}`}</strong>
    <span>{i.hazard === "earthquake" ? `Deprem tatbikatı (${i.district}),` : i.hazard === "flood" ? "Sel tatbikatı," : "Yangın tatbikatı,"} {dayClock(i.started_at)}{i.closed ? "" : i.drill ? ", duraklatıldı" : i.plan ? ", plan onaylı" : ", plan onaylanmadı"}</span></button>
    {!i.closed && (ask === i.id ? <div className="pinc__ask" role="alertdialog" aria-label="Olayı kapat"><p>Bu olay kapatılsın mı? Kaydı durur, ama yeniden açılamaz.</p><button className="pbtn pbtn--s" autoFocus onClick={() => setAsk(null)}>Vazgeç</button><button className="pbtn pbtn--s pbtn--main" disabled={busy} onClick={() => void onClose(i.id).then(() => setAsk(null))}>Kapat</button></div>
      : <button className="pbtn pbtn--s pinc__x" aria-label={`Kapat: ${i.hazard === "flood" ? `sel, ${i.district}` : i.hazard === "earthquake" && !i.quake ? `deprem, ${i.district}` : describe(info, [i.lon, i.lat])}`} onClick={() => setAsk(i.id)}>Kapat</button>)}</li>;
  return <section className="pidle">
    <h1>Yeni olay bildir</h1>
    {failed && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
    <div className="pstartrow"><button className="pbtn pbtn--main" disabled={placing} onClick={onStart}>{placing ? "Haritada yeri seçin" : "Yangın bildir"}</button><button className="pbtn pbtn--main" disabled={placing} onClick={() => onQuake()}>Deprem bildir</button><button className="pbtn pbtn--main" disabled={placing} onClick={onFlood}>Sel bildir</button><button className="pbtn" disabled={placing} onClick={() => onQuake(true)}>Tsunami uyarısı</button></div>
    {open.length === 0 && <p>Yangında yeri haritada işaretlenir, deprem ve selde ilçe seçilir. Durum özeti ve belediyenin yapabileceği ilk işler hazırlanır.</p>}
    <h2>{open.length ? `${open.length} açık olay var` : "Açık olay yok"}</h2>
    {open.length > 0 && <ul className="pinc">{open.map(row)}</ul>}
    <button className="pprep pprep--drill" onClick={onDrill}><strong>Zamana karşı tatbikat</strong><span>10 dakika: olaylar peş peşe gelir, siz birimlere iletirsiniz, sonunda karne çıkar</span></button>
    <button className="pprep pprep--field" onClick={onPhones}><strong>Saha ekranı</strong><span>Belediye birimi işini görür ve yanıtlar, muhtar mahallesini anlatır. Telefondan da açılabilir</span></button>
    <button className="pprep" onClick={onReady}><strong>Fethiye depreme hazır mı?</strong><span>Eksikler, kimin ne yapacağı, hangi yol kapanırsa kimin mahsur kalacağı</span></button>
    <button className="pprep pprep--team" onClick={onDepts}><strong>Birimler ve araçlar</strong><span>Hangi birim ne yapar, elinde ne var{told ? `. ${told} birim hazır ekibini bildirdi` : ""}</span></button>
    {past.length > 0 && <details><summary>Kapanan olaylar ({past.length})</summary><ul className="pinc">{past.map(row)}</ul></details>}
    {single && <details onToggle={(e) => setShowSingle(e.currentTarget.open)}><summary>Tek çıkışlı yerleşimler ({single.places.length})</summary><SingleList info={info} single={single} shown={showSingle} onPlace={onPlace} /></details>}
    <details><summary>Eklenen su noktaları ({own.length})</summary><p>Hidrant ve depo gibi açık haritada olmayan yerleri buraya ekleyin; olaylarda uzaklıkları hesaplanır.</p><OwnWaterList list={own} set={setOwn} go={onOwn} /><button className="pbtn pbtn--s" onClick={onWater}>+ Su noktası ekle</button></details>
    <Areas info={info} list={areas} set={setAreas} district={null} add={onArea} go={go} />
  </section>;
}

const windOf = (deg: string, kmh: string): WindIn => (deg === "" ? null : { from_deg: Number(deg), kmh: Number(kmh) });

/** Rüzgâr nereden gelsin: tahmin, elle ya da bilinmiyor. Tahmin gelene kadar seçim kilitlenmez. */
type WindMode = "forecast" | "manual" | "none";
function WindChoice({ air, mode, setMode, w, setW }: { air: Air; mode: WindMode; setMode: (m: WindMode) => void; w: { deg: string; kmh: string }; setW: (w: { deg: string; kmh: string }) => void }) {
  const opt = (m: WindMode, label: React.ReactNode, off = false) => <label className="pradio"><input type="radio" name="ruzgar" disabled={off} checked={mode === m} onChange={() => setMode(m)} /><span>{label}</span></label>;
  return <fieldset><legend>Rüzgâr</legend>
    {opt("forecast", <><b>Hava tahminini kullan</b><small>{!air ? "Alınıyor…" : air.data ? `Şu an ${windText(air.data.now)} (${air.data.provider}, ${clock(air.data.fetched_at)})` : air.old ? "Yalnız güncel olaylarda kullanılır" : "Alınamadı, internet bağlantısını kontrol edin"}</small></>, !!air && !air.data)}
    {opt("manual", <><b>Sahadan bilgi geldi, ben gireceğim</b><small>Muhtar veya ekip rüzgârı söylediyse</small></>)}
    {mode === "manual" && <WindFields {...w} set={(deg, kmh) => setW({ deg, kmh })} />}
    {opt("none", <><b>Şimdilik bilmiyorum</b><small>Yön gösterilmez, sonra eklenebilir</small></>)}
  </fieldset>;
}
const chosen = (m: WindMode, w: { deg: string; kmh: string }): WindIn => (m === "forecast" ? "forecast" : m === "manual" ? windOf(w.deg, w.kmh) : null);

function Confirm({ where, note, air: live, busy, failed, onStart, onCancel }: { where: string; note: string | null; air: Air; busy: boolean; failed: boolean; onStart: (at: string, w: WindIn) => void; onCancel: () => void }) {
  const [at, setAt] = useState(() => localInput(new Date()));
  const [w, setW] = useState({ deg: "", kmh: "" });
  const [picked, setPicked] = useState<WindMode | null>(null);
  const old = !!at && isOld(at), air: Air = old ? { point: "", data: null, old } : live;
  const mode = picked && !(old && picked === "forecast") ? picked : air && !air.data ? "none" : "forecast";  // görevli seçmediyse tahmin; alınamıyorsa bilinmiyor
  return <form className="pform" aria-labelledby="cf-h" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }} onSubmit={(e) => { e.preventDefault(); onStart(at, chosen(mode, w)); }}>
      <h1 id="cf-h">Yangın {where}</h1>
      {note && <p className="pwarn">{note}</p>}
      <label className="pfield">Ne zaman başladı?<input type="datetime-local" required autoFocus max={localInput(new Date())} value={at} onChange={(e) => setAt(e.target.value)} /></label>
      <WindChoice air={air} mode={mode} setMode={setPicked} w={w} setW={setW} />
      {failed && <p className="perr" role="alert">Kayıt yapılamadı. {mode === "forecast" ? "Rüzgârı elle girip yeniden deneyin." : "Bağlantıyı kontrol edip yeniden deneyin."}</p>}
      <FormEnd busy={busy} off={mode === "manual" && w.deg === ""} onCancel={onCancel} />
    </form>;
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
      <p className="pnote">{provider}, saat {clock(air.data.fetched_at)}</p></details>
  </>;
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
      <span>{pop == null ? "nüfus verisi yok" : `yaklaşık ${num(pop >= 1000 ? Math.round(pop / 100) * 100 : Math.round(pop / 10) * 10)} kişi`}, tek yol {shortKm(e.road!.km)}{e.road!.name ? ` (${e.road!.name})` : ""}{e.track ? ", toprak yol da var" : ""}</span></li>)}</ul></details>)}</div>;
}

/** Yollar: kim yolsuz kaldı, kimin tek çıkışı yangının önünde. */
function Exits({ info, roads, failed, near }: { info: MapInfo; roads: Roads | null; failed: boolean; near: Near[] }) {
  if (failed) return <section className="pexits"><h2>Yollar</h2><p>Yol durumu hesaplanamadı.</p></section>;
  if (!roads) return <section className="pexits"><h2>Yollar</h2><p>Yollar denetleniyor…</p></section>;
  const who = (e: Exit) => near.find((n) => n.at[0] === e.at[0] && n.at[1] === e.at[1])!, { cut, risk, one, none } = roads;
  return <section className="pexits" aria-labelledby="ex-h"><h2 id="ex-h">Yollar</h2>
    {cut.length > 0 && <div className="pexit pexit--cut" role="status"><strong>Araç yolu kalmayan yerler</strong><ul>{cut.map((e) => <li key={e.at.join()}><b>{e.name}</b>, {people(who(e))}. {e.track ? "Haritada toprak yol var, geçilip geçilmediği bilinmiyor." : "Haritada başka yol yok."}<Heli info={info} at={e.at} /></li>)}</ul></div>}
    {risk.length > 0 && <div className="pexit"><strong>Tek çıkışı rüzgâr yönünde kalan yerler</strong><ul>{risk.map((e) => <li key={e.at.join()}><b>{e.name}</b>, {people(who(e))}. Tek yol: {roadName(e)}, {shortKm(e.road!.km)}.{e.track ? " Toprak yol da var." : ""}</li>)}</ul></div>}
    {one.length > 0 && <p>Tek çıkışlı, yolu rüzgâr yönünde değil: {one.map((e) => e.name).join(", ")}.</p>}
    {none.length > 0 && <p>Haritada araç yolu bağlantısı bulunamayan: {none.map((e) => e.name).join(", ")}. Kayıt eksik olabilir.</p>}
    {!cut.length && !risk.length && !one.length && !none.length && <p>{NEAR_KM} km içindeki yerleşimlerin en az iki çıkış yolu var.</p>}
  </section>;
}

/** İlk bakış: yangın nereye itiliyor, önünde kim var. Numaralar haritadakiyle aynıdır. */
function Status({ info, incident, near, front, air, changeWind, busy, top }: { top: React.ReactNode; info: MapInfo; incident: Incident; near: Near[]; front: Near[]; air: Air; changeWind: (w: WindIn) => Promise<boolean>; busy: boolean }) {
  const [form, setForm] = useState<{ deg: string; kmh: string } | null>(null);
  const [picked, setPicked] = useState<WindMode | null>(null);
  const w = incident.wind, known = hasDir(w), mode = picked ?? (air && !air.data ? "manual" : "forecast"), a = near[0];
  const openForm = () => { setPicked(null); setForm({ deg: w ? String((Math.round(w.from_deg / 45) * 45) % 360) : "", kmh: w ? String(Math.round(w.kmh)) : "" }); };
  return <section className="psum" aria-labelledby="sum-h">
    <div className="pway"><Compass to={known ? w.from_deg + 180 : null} size={104} />
      <div><p>Yangın nereye gidiyor?</p><h1 id="sum-h">{known ? <>Rüzgâr <b>{windTo(w)}</b> itiyor</> : w ? "Rüzgâr çok hafif, belli bir yön yok" : "Rüzgâr girilmedi, yön bilinmiyor"}</h1></div></div>
    <p>Yangın {describe(info, [incident.lon, incident.lat])}. Başlangıç: {dayClock(incident.started_at)}.</p>
    {top}
    {known && <h2 id="sira">{front.length ? "Bu yöndeki yerleşimler" : `Bu yönde ${NEAR_KM} km içinde yerleşim yok`}</h2>}
    {known && front.length > 0 && <><ol className="pfront">{front.map((n, k) => <li key={`${n.name}${n.km}`}><b>{k + 1}</b><div><strong>{n.name}</strong><span>{distText(n)}</span></div><span>{people(n)}</span></li>)}</ol>
      <p className="pnote">Yakından uzağa. Yangın yana da ilerleyebilir.</p></>}
    {!(known && front.includes(a)) && a && <p>En yakın yerleşim: <strong>{a.name}</strong>, {distText(a)}, {people(a)}.</p>}
    <div className="pwindnow"><h2>Rüzgâr</h2><p><strong>{windText(w)}</strong> {w && <Src k={w.source === "forecast" ? "forecast" : "manual"} />}</p>
      {air?.data?.now.humidity != null && <p>Sıcaklık {num(Math.round(air.data.now.temp_c!))} °C, nem %{num(Math.round(air.data.now.humidity))} <Src k="forecast" /></p>}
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
    {plan && !dirty && <p className="pok" role="status">✓ Plan saat {clock(plan.at)} onaylandı ve kaydedildi.</p>}
    <div className="papprove__row">
      {!incident.closed && (!plan || dirty || stale) && <button className="pbtn pbtn--main" disabled={!count || busy || !ready} onClick={approve}>{!ready ? "Yollar hesaplanıyor…" : plan ? "Yeniden onayla" : `Planı onayla (${count} görev)`}</button>}
      {plan && !dirty && <button className={stale ? "pbtn" : "pbtn pbtn--main"} onClick={print}>Raporu yazdır</button>}
    </div>
  </div>;
}

function Places({ list }: { list: Near[] }) {
  return <details className="pall"><summary>Çevredeki bütün yerleşimler, yakından uzağa</summary>
    <ol className="pplaces">{list.slice(0, 12).map((p) => <li key={`${p.name}${p.km}`}><strong><Dir deg={p.deg} /> {p.name}</strong><span>{distText(p)}</span>
      <span>{people(p)}</span>{p.downwind && <b className="pdown">rüzgâr yönünde</b>}</li>)}</ol></details>;
}

const logText = (e: LogEntry, titles: Record<string, string>, hazard: Incident["hazard"]) => ({
  quake: () => `Deprem bilgisi kaydedildi: ${magText(e.quake!)}`, report: () => (e.report!.open ? `Bildirim: ${KIND[e.report!.kind].toLocaleLowerCase("tr")}${factsOf(e.report!) && ` (${factsOf(e.report!)})`}, ${e.report!.place}${e.report!.note ? `. Not: ${e.report!.note}` : ""}` : `Bildirim kaldırıldı: ${e.report!.place}`),
  help: () => `${e.help!.open ? "Saha destek istedi" : "Destek isteği kalktı"}: ${NEED[e.help!.need].toLocaleLowerCase("tr")}`,
  hood: () => `Mahalle durumu: ${e.hood!.place}, ${(hoodText(e.hood!) || "Sorun bildirilmedi").toLocaleLowerCase("tr")}${e.hood!.note ? `. Not: ${e.hood!.note}` : ""}`, seen: () => (e.seen!.note ? `Sahaya yanıt: ${e.seen!.note}` : "Sahadan gelen görüldü"),
  drill: () => (e.drill === "pause" ? "Tatbikat duraklatıldı" : "Tatbikat sürdürüldü"),
  open: () => e.drill ? "Zamana karşı tatbikat başladı" : e.quake ? `Olay açıldı. Deprem: ${magText(e.quake)} (${e.quake.source === "manual" ? "elle girildi" : e.quake.source})` : e.district ? `Olay açıldı. ${hazard === "flood" ? "Sel ve heyelan" : "Deprem"} masası: ${e.district}${hazard === "flood" ? "" : ", büyüklük bilinmiyor"}` : `Olay açıldı. Rüzgâr: ${windText(e.wind ?? null)}${e.wind?.source === "forecast" ? " (tahmin)" : ""}`, wind: () => `Rüzgâr ${e.wind?.source === "forecast" ? "tahminden kaydedildi" : "elle girildi"}: ${windText(e.wind ?? null)}`,
  shore: () => (e.shore === "warning" ? "Tsunami uyarısı var, kıyı görevleri eklendi" : "Tsunami uyarısı yok ya da kalktı"),
  perimeter: () => (e.ring ? `Yangın sınırı çizildi: yaklaşık ${num(Math.round(hectares(e.ring)))} hektar` : "Yangın sınırı kaldırıldı"), road: () => `Yol ${e.road!.closed ? "kapatıldı" : "yeniden açıldı"}: ${e.road!.name ?? "adsız yol"}`,
  unit: () => `${unitName(e.unit!)} (${isExt(e.unit!) ? `${e.unit!.owner}, ` : ""}${e.unit!.place}): ${stateText(e.unit!).toLocaleLowerCase("tr")}${e.unit!.reply ? `. ${e.unit!.reply}` : ""}`,
  task: () => `Görev ${{ todo: "başlamadı", doing: "başladı", done: "bitti" }[e.task!.state]}: ${titles[e.task!.id] ?? e.task!.id}`,
  plan: () => `Plan onaylandı: ${e.items!.filter((i) => i.state === "ok").length} görev`, close: () => (e.role === "Tatbikat" ? "Süre doldu, tatbikat bitti" : "Olay kapatıldı"),
})[e.kind]();
function Log({ incident: { log, hazard } }: { incident: Incident }) {
  const titles = Object.fromEntries(log.flatMap((e) => e.items ?? []).map((t) => [t.id, t.title]));
  return <section className="plog"><h2>Kayıtlar, yeniden eskiye</h2><ol>{[...log].reverse().map((e, i) => <li key={i}><time dateTime={e.at}>{clock(e.at)}</time><span>{logText(e, titles, hazard)}</span><small>{e.role}</small></li>)}</ol></section>;
}

const HeliKeys = () => <><span className="pkey"><i className="pkey__pad"><HeliIcon /></i>Helikopter pisti</span><span className="pkey"><i className="pkey__pad pkey__pad--field"><HeliIcon /></i>Uygun boyda futbol sahası</span></>;
const PeopleKeys = () => <span className="pkey pkey--holes">Kilometrekarede kişi (tahmin):&nbsp; {[["#f6c1dc", "100+"], ["#e57fb5", "500+"], ["#b8387f", "2.000+"], ["#6d0f4a", "5.000+"]].map(([c, t]) => <span key={t} className="pkey__pop"><i style={{ background: c }} />{t}</span>)}</span>;
function Legend({ theme, wind, exit }: { theme: Theme; wind: Wind | null; exit: boolean }) {
  return <div className="psteps" aria-label="Harita açıklaması">
    <span className="pkey">{hasDir(wind) ? <><i style={{ background: COLORS[theme].fire[2], opacity: 0.6 }} />Rüzgârın ittiği yön</> : wind ? "Rüzgâr çok hafif, yön gösterilmiyor" : "Rüzgâr girilmedi, yön gösterilmiyor"}</span>
    {exit && <span className="pkey"><i className="pkey__exit" />Tek çıkış yolu</span>}
    <span className="pkey">Kesik halkalar: {RINGS_KM.join(", ")} km</span></div>;
}

