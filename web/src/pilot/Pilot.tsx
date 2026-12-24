// Muğla pilotu: harita ortada, sıralı bilgi yanda. Her kayıt sunucudaki günlüğe yazılır.
import type { Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useState } from "react";
import "./pilot.css";
import {
  DUTIES, FACILITIES, CALM_KMH, NEAR_KM, WIND_OPTIONS, api, clock, dayClock, describe, differs, distText, hasDir, isOld, loadInfo, missing, monthName, nearby, nearest, nextShift, num, people, proposeTasks, shapeOf, split, windFrom, windTo,
  type FacilityKey, type Forecast, type Incident, type LogEntry, type LonLat, type MapInfo, type Near, type PlanItem, type Road, type Task, type Wind, type WindIn,
} from "./data";
import { crosses, hectares, inside } from "./geo";
import PilotMap, { MUGLA, type Pick } from "./PilotMap";
import { COLORS, LAND, RINGS_KM, fireBounds, type Theme } from "./style";

interface Item extends Omit<Task, "why" | "alt"> { why?: string; alt?: string; state: "ok" | "off"; edited: boolean }
type Phase = "list" | "placing" | "confirm" | "open";
type Tool = "ring" | "road" | null;  // açık olayda haritada yapılan iş
type Air = { point: string; data: Forecast | null; old?: boolean } | null;  // data null: tahmin alınamadı ya da olay eski tarihli
const PICK_ZOOM = 11;  // daha uzaktan yapılan işaret kilometrelerce şaşar: önce yakınlaştırılır

const q = () => new URLSearchParams(location.search);
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** Bilginin nereden geldiği: her biri farklı işaret ve çizgi, yalnız renge dayanmaz. */
function Src({ k }: { k: "forecast" | "manual" }) {
  const t = { forecast: ["◌", "tahmin"], manual: ["✎", "elle girildi"] }[k];
  return <span className={`src src--${k}`}><span aria-hidden="true">{t[0]}</span> {t[1]}</span>;
}

/** Onaylı plan varsa o, yoksa öneriler. Öneride olup planda olmayan yeni iş (ör. rüzgâr değişince) eklenmez: plan görevlinindir. */
function itemsOf(i: Incident, near: Near[]): Item[] {
  const tips = proposeTasks(i, near);
  if (!i.plan) return tips.map((t) => ({ ...t, state: "ok", edited: false }));
  return i.plan.items!.map((p) => { const t = tips.find((x) => x.id === p.id); return { ...p, why: t?.why, alt: p.edited ? undefined : t?.alt }; });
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
  const [shade, setShade] = useState(true);
  const [facilities, setFacilities] = useState<Set<FacilityKey>>(new Set());
  const [map, setMap] = useState<MlMap | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>(null);
  const [ring, setRing] = useState<LonLat[]>([]);
  const [air, setAir] = useState<Air>(null);

  useEffect(() => { Promise.all([loadInfo(), api.list()]).then(([i, l]) => { setInfo(i); setIncidents(l); }).catch(() => setError("load")); }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const u = q();
    u.set("tema", theme === "dark" ? "koyu" : "acik");
    history.replaceState(null, "", `?${u}`);
  }, [theme]);

  const incident = phase === "open" ? incidents.find((i) => i.id === current) ?? null : null;
  const near = useMemo(() => (info && incident ? nearby(info, incident, incident.wind) : []), [info, incident]);
  const fire = useMemo(() => {
    const point: LonLat | null = incident ? [incident.lon, incident.lat] : phase === "confirm" ? draft : null;
    return point && { point, shape: incident ? shapeOf(incident) : [point], drawn: !!incident?.ring, wind: incident?.wind ?? null, roads: incident?.roads ?? [] };
  }, [incident, draft, phase]);
  const others = useMemo(() => incidents.filter((i) => !i.closed && i.id !== incident?.id).map((i): LonLat => [i.lon, i.lat]), [incidents, incident]);

  useEffect(() => {
    if (!map || !incident) return;
    map.fitBounds(fireBounds({ shape: shapeOf(incident), wind: incident.wind }), { padding: { top: 56, right: 48, bottom: 72, left: 24 }, duration: 700 });
    // kaynak satırı başlangıçta açık görünür; olay sırasında (i) düğmesine toplanır
    const a = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
    a?.classList.remove("maplibregl-compact-show"); a?.removeAttribute("open");
  }, [map, incident?.id, incident?.wind, incident?.ring]); // eslint-disable-line react-hooks/exhaustive-deps

  // hava tahmini: olay yeri belli olunca ve açık kaldıkça 10 dakikada bir
  const airPoint = phase === "confirm" ? draft : incident && !incident.closed ? ([incident.lon, incident.lat] as LonLat) : null, airKey = airPoint?.join() ?? "";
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
    if (tool === "ring") { setRing((r) => (r.length < 200 ? [...r, p] : r)); setHint(null); return; }
    if (tool === "road") {
      if (!road) { setHint(loaded ? "Burada yol yok. Yakınlaştırıp yolun üstüne dokunun." : "Yol haritası yüklenmedi, yol seçilemiyor. Birkaç saniye sonra yeniden dokunun."); return; }
      if (!busy) void addRoad({ id: `y${Date.now().toString(36)}`, at: road.at, name: road.name ?? `${nearest(info!, road.at)?.n[0]} yakınındaki yol`, closed: true });
      return;
    }
    if (phase !== "placing" || !info) return;
    if (!inside(info.province, p)) { setHint("Burası Muğla sınırı dışında. İl içinde bir yere dokunun."); return; }
    if (zoom < PICK_ZOOM) { setHint("Yakınlaştırdım. Şimdi tam yerine dokunun."); map?.easeTo({ center: p, zoom: 12.5, duration: 600 }); return; }
    if (water) { setHint("Burası su. Yangının karadaki yerine dokunun."); return; }
    setHint(loaded ? null : "Su haritası yüklenmedi: noktanın karada olduğunu kontrol edin."); setDraft(p); setPhase("confirm");
  }, [phase, info, map, tool, busy, incident]); // eslint-disable-line react-hooks/exhaustive-deps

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
    setCurrent(i.id); setItems(itemsOf(i, nearby(info!, i, i.wind))); setDirty(false); setError(null); setTool(null); setRing([]); setPhase("open");
  };
  const toList = () => { setTool(null); setRing([]); setPhase("list"); setCurrent(null); setDraft(null); setHint(null); setError(null); map?.fitBounds(MUGLA, { duration: 600 }); };
  const start = async (startedAt: string, wind: WindIn) => {
    const r = await save(() => api.open({ mode: "drill", lon: draft![0], lat: draft![1], started_at: new Date(startedAt).toISOString(), wind }));
    if (r) show(r);
  };
  /** Durum kaydı (rüzgâr, sınır, yol): onaylanmamış ve düzeltilmemiş öneriler yenilenir, görevlinin düzelttiği işler ezilmez. */
  const update = async (b: Parameters<typeof api.add>[1]) => {
    const r = await save(() => api.add(incident!.id, b));
    if (r && !r.plan && !dirty) setItems(itemsOf(r, nearby(info!, r, r.wind)));
    return !!r;
  };
  const changeWind = (wind: WindIn) => update({ kind: "wind", wind });
  const addRoad = async (road: Road) => {
    if (await update({ kind: "road", road })) setHint(road.closed ? `Kapatıldı: ${road.name ?? "adsız yol"}. Başka kapalı yol varsa ona da dokunun.` : null);
  };
  const saveRing = async () => {
    if (crosses(ring)) { setHint("Çizgi kendini kesiyor. Son noktaları geri alın."); return; }
    if (await update({ kind: "perimeter", ring })) { setTool(null); setRing([]); }
  };
  const startTool = (t: Tool) => { setTool(t); setRing([]); setHint(null); setError(null); window.scrollTo({ top: 0 }); };
  const edit = (id: string, patch: Partial<Item>) => { setItems((v) => v.map((t) => (t.id === id ? { ...t, ...patch } : t))); setDirty(true); };
  const approve = async () => {
    const r = await save(() => api.add(incident!.id, { kind: "plan", items: items.map(({ id, title, who, state, edited }): PlanItem => ({ id, title, who, state, edited })) }));
    if (r) setDirty(false);
  };
  const close = async () => { if (await save(() => api.add(incident!.id, { kind: "close" }))) toList(); };
  // çıktı her zaman açık temayla basılır: koyu harita kâğıtta okunmaz
  const print = () => {
    if (!map) return;
    const back = theme;
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      setShot(map.getCanvas().toDataURL("image/jpeg", 0.85));
      setTimeout(() => { window.print(); setTheme(back); }, 150);
    };
    const ready = () => { if (map.getContainer().dataset.theme === "light") { map.once("idle", go); map.triggerRepaint(); } else if (!done) setTimeout(ready, 50); };
    setTheme("light");
    ready();
    setTimeout(go, 8000);  // harita karoları gelmezse çıktı yine alınır
  };

  if (error === "load") return <main className="pmsg"><p>Harita veya kayıtlar yüklenemedi. Sayfayı yenileyin; sürerse sunucunun açık olduğunu kontrol edin.</p></main>;
  if (!info) return <main className="pmsg"><p>Harita yükleniyor…</p></main>;

  return (
    <div className="pilot" data-mode={incident || phase === "confirm" ? "drill" : "none"}>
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
        <div className={phase === "placing" || tool ? "pmapwrap pmapwrap--placing" : "pmapwrap"}>
          <PilotMap theme={theme} info={info} sat={sat} showLand={showLand} shade={shade} facilities={facilities} fire={fire} others={others} draft={ring} onPick={onPick} onReady={setMap} />
          <div className="pleft">
            {!incident && <Search info={info} onGo={(p) => map?.easeTo({ center: p, zoom: 13, duration: 700 })} />}
            <Layers info={info} sat={sat} setSat={setSat} showLand={showLand} setLand={setLand} shade={shade} setShade={setShade} facilities={facilities} setFacilities={setFacilities} theme={theme} />
          </div>
          {phase === "placing" && <div className="pplace" role="status">
            <p><strong>Yangının yerine dokunun.</strong> {hint ?? "Yaklaşık yer yeterli."}</p>
            <button className="pbtn" onClick={toList}>Vazgeç</button>
          </div>}
          {tool && <div className="pplace" role="status">
            <p><strong>{tool === "ring" ? "Yangının çevresine sırayla dokunun." : "Kapalı yolun üstüne dokunun."}</strong> {error === "save" ? "Kayıt yapılamadı, yeniden deneyin." : hint ?? (tool === "ring" ? (ring.length < 3 ? "En az 3 nokta gerekir." : `Yaklaşık ${num(Math.round(hectares(ring)))} hektar.`) : "Kapanmanın olduğu yere yakın dokunun.")}</p>
            {tool === "ring" ? <><button className="pbtn" disabled={!ring.length} onClick={() => { setRing(ring.slice(0, -1)); setHint(null); }}>Geri al</button>
              <button className="pbtn" onClick={() => startTool(null)}>Vazgeç</button><button className="pbtn pbtn--main" disabled={ring.length < 3 || busy} onClick={saveRing}>Kaydet</button></>
              : <button className="pbtn pbtn--main" onClick={() => startTool(null)}>Bitti</button>}
          </div>}
          {incident && !tool && <Legend theme={theme} wind={incident.wind} />}
        </div>
        <aside className="pside">
          {incident ? <>
            <button className="plink pback" onClick={toList}>← Olay listesi</button>
            <Summary info={info} incident={incident} near={near} air={here} changeWind={changeWind} busy={busy} />
            <Marks incident={incident} tool={tool} busy={busy} startTool={startTool} clearRing={() => update({ kind: "perimeter", ring: null })} addRoad={addRoad} />
            <Tasks key={incident.id} incident={incident} items={items} dirty={dirty} edit={edit} />
            <Places list={near} />
            <Log log={incident.log} />
            <Technical info={info} />
            {!incident.closed && <button className="pbtn" disabled={busy} onClick={close}>Olayı kapat</button>}
            <Approve incident={incident} count={items.filter((t) => t.state === "ok").length} dirty={dirty} busy={busy} failed={error === "save"} approve={approve} print={print} />
          </> : <List info={info} incidents={incidents} placing={phase === "placing"} onStart={() => { setHint(null); setPhase("placing"); window.scrollTo({ top: 0 }); }} onOpen={show} />}
        </aside>
      </div>
      {phase === "confirm" && draft && <Confirm where={describe(info, draft)} note={hint} air={here} busy={busy} failed={error === "save"} onStart={start} onCancel={toList} />}
      {incident && <Sheet info={info} incident={incident} near={near} air={here} shot={shot} sat={sat} />}
    </div>
  );
}

function List({ info, incidents, placing, onStart, onOpen }: { info: MapInfo; incidents: Incident[]; placing: boolean; onStart: () => void; onOpen: (i: Incident) => void }) {
  const open = incidents.filter((i) => !i.closed), past = incidents.filter((i) => i.closed);
  const row = (i: Incident) => <li key={i.id}><button onClick={() => onOpen(i)}><strong>{describe(info, [i.lon, i.lat])}</strong>
    <span>Yangın tatbikatı, {dayClock(i.started_at)}{i.closed ? "" : i.plan ? ", plan onaylı" : ", plan onaylanmadı"}</span></button></li>;
  return <section className="pidle">
    <h1>{open.length ? `${open.length} açık olay var` : "Açık olay yok"}</h1>
    {open.length > 0 && <ul className="pinc">{open.map(row)}</ul>}
    <p>Yangın ihbarı geldiyse yerini haritada işaretleyin. Durum özeti ve belediyenin yapabileceği ilk işler hazırlanır.</p>
    <button className="pbtn pbtn--main" disabled={placing} onClick={onStart}>{placing ? "Haritada yeri seçin" : "Yangın bildir"}</button>
    {past.length > 0 && <details><summary>Kapanan olaylar ({past.length})</summary><ul className="pinc">{past.map(row)}</ul></details>}
    <details><summary>Eksik veriler ({missing(info).length})</summary><ul>{missing(info).map((m) => <li key={m}>{m}</li>)}</ul></details>
  </section>;
}

function Search({ info, onGo }: { info: MapInfo; onGo: (p: LonLat) => void }) {
  const [text, setText] = useState("");
  const norm = (s: string) => s.toLocaleLowerCase("tr");
  const hits = useMemo(() => {
    const t = norm(text.trim());
    if (t.length < 2) return [];
    return info.places.filter(([n]) => norm(n).includes(t)).sort((a, b) => Number(norm(b[0]).startsWith(t)) - Number(norm(a[0]).startsWith(t)) || a[0].localeCompare(b[0], "tr")).slice(0, 7);
  }, [text, info]);
  const go = (p: (typeof hits)[number]) => { onGo([p[2], p[3]]); setText(""); };
  return <form className="psearch" role="search" onSubmit={(e) => { e.preventDefault(); if (hits[0]) go(hits[0]); }}>
    <input type="search" aria-label="Mahalle veya köy ara" placeholder="Mahalle veya köy ara" value={text} onChange={(e) => setText(e.target.value)} />
    {text.trim().length >= 2 && <ul>{hits.map((p) => <li key={`${p[2]},${p[3]}`}><button type="button" onClick={() => go(p)}>{p[0]} <small>{p[4] ?? "il dışı"}</small></button></li>)}
      {!hits.length && <li className="psearch__none">Bu adla yer bulunamadı</li>}</ul>}
  </form>;
}

function WindFields({ deg, kmh, set }: { deg: string; kmh: string; set: (deg: string, kmh: string) => void }) {
  return <>
    <label className="pfield">Rüzgâr nereden esiyor?<select required value={deg} onChange={(e) => set(e.target.value, kmh)}><option value="">Seçin</option>{WIND_OPTIONS.map((o) => <option key={o.deg} value={o.deg}>{o.label}</option>)}</select></label>
    <label className="pfield">Hızı (km/saat)<input type="number" inputMode="numeric" required min={0} max={200} value={kmh} onChange={(e) => set(deg, e.target.value)} /></label>
  </>;
}
const windOf = (deg: string, kmh: string): WindIn => (deg === "" ? null : { from_deg: Number(deg), kmh: Number(kmh) });

/** Rüzgâr nereden gelsin: tahmin, elle ya da bilinmiyor. Tahmin gelene kadar seçim kilitlenmez. */
type WindMode = "forecast" | "manual" | "none";
function WindChoice({ air, mode, setMode, w, setW }: { air: Air; mode: WindMode; setMode: (m: WindMode) => void; w: { deg: string; kmh: string }; setW: (w: { deg: string; kmh: string }) => void }) {
  const opt = (m: WindMode, label: React.ReactNode, off = false) => <label className="pradio"><input type="radio" name="ruzgar" disabled={off} checked={mode === m} onChange={() => setMode(m)} /><span>{label}</span></label>;
  return <fieldset><legend>Rüzgâr</legend>
    {opt("forecast", !air ? "Hava tahmini alınıyor…" : air.data ? <>Hava tahmini: {windText(air.data.now)}</> : air.old ? "Hava tahmini yalnız güncel olaylarda kullanılır" : "Hava tahmini alınamadı", !!air && !air.data)}
    {opt("manual", "Elle gireceğim")}
    {mode === "manual" && <WindFields {...w} set={(deg, kmh) => setW({ deg, kmh })} />}
    {opt("none", "Bilmiyorum")}
  </fieldset>;
}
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
      <div className="pdialog__end"><button type="button" className="pbtn" onClick={onCancel}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy}>Tatbikatı başlat</button></div>
    </form>
  </div>;
}

const title = (i: Incident, near: Near[]) => [hasDir(i.wind) ? `Rüzgâr yangını ${windTo(i.wind)} itiyor` : i.wind ? "Rüzgâr çok hafif" : "Rüzgâr bilinmiyor", near[0] ? (near[0].km === 0 ? `${near[0].name} sınırın içinde` : `en yakın yerleşim ${near[0].name}`) : `${NEAR_KM} km içinde yerleşim yok`].join(", ");
const windText = (w: Wind | null) => (!w ? "veri eksik" : (w.kmh >= CALM_KMH ? `${windFrom(w)}, ${num(Math.round(w.kmh))} km/sa` : `çok hafif (${num(Math.round(w.kmh))} km/sa), yönü belirsiz`) + (w.gust_kmh && w.gust_kmh >= w.kmh + 10 ? `, esinti ${num(Math.round(w.gust_kmh))}` : ""));
const windSrc = (w: Wind) => (w.source === "forecast" ? "forecast" : "manual");
const ahead = (near: Near[]) => near.filter((p) => p.downwind).slice(0, 3).map((p) => p.name).join(", ");

/** Rüzgâr değişimi uyarısı: kayıttaki rüzgâr artık tahmine uymuyorsa ya da önümüzdeki 12 saatte belirgin değişecekse. */
function WindAhead({ info, incident, air, changeWind, busy }: { info: MapInfo; incident: Incident; air: Air; changeWind: (w: WindIn) => Promise<boolean>; busy: boolean }) {
  if (incident.closed || !air) return null;
  if (!air.data) return <p className="pnote">{air.old ? "Olay eski tarihli: güncel hava tahmini uygulanmıyor." : "Hava tahmini şu an alınamıyor. Rüzgârı sahadan öğrenip elle girin."}</p>;
  const { now, hours, provider } = air.data, w = incident.wind, stale = !!w && differs(w, now), next = nextShift(stale || !w ? now : w, air.data);
  const to = next && hasDir(next) ? nearby(info, incident, next).filter((p) => p.downwind).slice(0, 3).map((p) => p.name).join(", ") : "";
  return <>
    {(stale || !w) && <div className="pwarn"><p>{w ? "Tahmine göre rüzgâr şu an kayıttakinden farklı" : "Hava tahmini var"}: {windText(now)}. <Src k="forecast" /></p><button className="plink" disabled={busy} onClick={() => changeWind("forecast")}>Tahmini kaydet</button></div>}
    {next && <div className="pwarn"><p><strong>Saat {clock(next.valid_at)} civarında rüzgâr değişebilir:</strong> {windText(next)}.{hasDir(next) && ` Yangını ${windTo(next)} iter${to ? `; o yönde ${to}` : ""}.`} <Src k="forecast" /></p></div>}
    <details className="plog"><summary>Saat saat rüzgâr tahmini</summary><ol>{hours.map((h) => <li key={h.valid_at}><time dateTime={h.valid_at}>{clock(h.valid_at)}</time><span>{windText(h)}</span></li>)}</ol>
      <p className="pnote">Kaynak: {provider}, alındığı saat {clock(air.data.fetched_at)}. Ölçüm değildir; vadide ve kıyıda rüzgâr farklı olabilir, sahadan doğrulatın.</p></details>
  </>;
}

function Marks({ incident, tool, busy, startTool, clearRing, addRoad }: { incident: Incident; tool: Tool; busy: boolean; startTool: (t: Tool) => void; clearRing: () => void; addRoad: (r: Road) => void }) {
  const { ring, roads, closed } = incident;
  if (closed && !ring && !roads.length) return null;
  return <section className="pmarks" aria-labelledby="mk-h"><h2 id="mk-h">Haritada işaretle</h2>
    {!closed && <div className="papprove__row"><button className="pbtn" aria-pressed={tool === "ring"} onClick={() => startTool("ring")}>{ring ? "Sınırı yeniden çiz" : "Yangın sınırını çiz"}</button>
      <button className="pbtn" aria-pressed={tool === "road"} onClick={() => startTool("road")}>Yol kapat</button></div>}
    {ring && <p>Çizilen alan yaklaşık {num(Math.round(hectares(ring)))} hektar <Src k="manual" /> {!closed && <button className="plink" disabled={busy} onClick={clearRing}>Sınırı kaldır</button>}</p>}
    {roads.length > 0 && <ul>{roads.map((r) => <li key={r.id}><span>Kapalı: <strong>{r.name ?? "adsız yol"}</strong> <Src k="manual" /></span>{!closed && <button className="plink" disabled={busy} onClick={() => addRoad({ ...r, closed: false })}>Yeniden aç</button>}</li>)}</ul>}
  </section>;
}

function Summary({ info, incident, near, air, changeWind, busy }: { info: MapInfo; incident: Incident; near: Near[]; air: Air; changeWind: (w: WindIn) => Promise<boolean>; busy: boolean }) {
  const [form, setForm] = useState<{ deg: string; kmh: string } | null>(null);
  const [picked, setPicked] = useState<WindMode | null>(null);
  const w = incident.wind, mode = picked ?? (air && !air.data ? "manual" : "forecast");
  return <section className="psum" aria-labelledby="sum-h">
    <h1 id="sum-h">{title(incident, near)}</h1>
    <p className="psum__lead">Yangın {describe(info, [incident.lon, incident.lat])}. Başlangıç: {dayClock(incident.started_at)}. {hasDir(w) && <>Rüzgârın ittiği yönde: <strong>{ahead(near) || `${NEAR_KM} km içinde yerleşim yok`}</strong>.</>}</p>
    <dl className="pfacts">
      {near[0] && <div><dt>{near[0].name} çevresinde bir gecede{near[0].guests && ` (${monthName(incident.started_at)})`}</dt><dd>{people(near[0])}</dd>{split(near[0]) && <small>{split(near[0])}</small>}{(near[0].pop != null || near[0].guests) && <Src k="forecast" />}</div>}
      <div><dt>Rüzgâr</dt><dd>{windText(w)}</dd>{w && <Src k={windSrc(w)} />}
        {!incident.closed && !form && <button className="plink" onClick={() => { setPicked(null); setForm({ deg: w ? String(Math.round(w.from_deg / 45) * 45 % 360) : "", kmh: w ? String(Math.round(w.kmh)) : "" }); }}>{w ? "Rüzgârı değiştir" : "Rüzgârı gir"}</button>}</div>
    </dl>
    {form && <form className="pwind" onSubmit={async (e) => { e.preventDefault(); if (await changeWind(chosen(mode, form))) setForm(null); }}>
      <WindChoice air={air} mode={mode} setMode={setPicked} w={form} setW={setForm} />
      <div className="pdialog__end"><button type="button" className="pbtn" onClick={() => setForm(null)}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy}>Kaydet</button></div></form>}
    <WindAhead info={info} incident={incident} air={air} changeWind={changeWind} busy={busy} />
    <p className="pnote">Varış saati ve sırası gösterilmiyor: tahmin, geçmiş yangınlarda yeterince tutmadı. Yalnız rüzgâr yönü ve mesafe var. Yangın rüzgâra karşı da ilerleyebilir.</p>
  </section>;
}

function Tasks({ incident, items, dirty, edit }: { incident: Incident; items: Item[]; dirty: boolean; edit: (id: string, p: Partial<Item>) => void }) {
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const saved = !!incident.plan && !dirty, locked = incident.closed;
  return <section className="ptasks" aria-labelledby="t-h">
    <div className="ptasks__head"><h2 id="t-h">{incident.plan ? "Plan" : "Önerilen ilk işler"}</h2>
      {items.length > 3 && <button className="plink" onClick={() => setMore(!more)}>{more ? "Yalnız ilk 3" : `${items.length - 3} iş daha`}</button>}</div>
    <ol>{(more ? items : items.slice(0, 3)).map((t) => <li key={t.id} data-state={t.state === "off" ? "off" : saved ? "ok" : "open"}>
      {editing === t.id ? <form onSubmit={(e) => { e.preventDefault(); setEditing(null); }}>
        <label className="pfield">İş<textarea rows={2} autoFocus required maxLength={300} value={t.title} onChange={(e) => edit(t.id, { title: e.target.value, edited: true, state: "ok" })} /></label>
        <label className="pfield">Kim yapacak<select value={t.who} onChange={(e) => edit(t.id, { who: e.target.value, edited: true, state: "ok" })}>{DUTIES.map((d) => <option key={d}>{d}</option>)}</select></label>
        <button className="pbtn">Tamam</button>
      </form> : <>
        <p className="ptask__title">{t.title}</p>
        <p className="ptask__who">{t.who}{t.edited && <Src k="manual" />}{t.state === "off" ? <span>plandan çıkarıldı</span> : saved && <span className="pok">✓ onaylandı</span>}</p>
        <div className="ptask__act">
          {!locked && <><button className="plink" onClick={() => setEditing(t.id)}>Düzelt</button>
            <button className="plink" onClick={() => edit(t.id, { state: t.state === "off" ? "ok" : "off" })}>{t.state === "off" ? "Geri al" : "Çıkar"}</button></>}
          {t.why && <details><summary>Neden?</summary><p>{t.why}</p>{t.alt && !locked && <p>Alternatif: {t.alt}. <button className="plink" onClick={() => edit(t.id, { title: t.alt, alt: t.title, edited: true, state: "ok" })}>Bunu seç</button></p>}</details>}
        </div>
      </>}
    </li>)}</ol>
  </section>;
}

/** Yan sütunun altına sabit: onay düğmesi kaydırmadan hep görünür. */
function Approve({ incident, count, dirty, busy, failed, approve, print }: { incident: Incident; count: number; dirty: boolean; busy: boolean; failed: boolean; approve: () => void; print: () => void }) {
  const plan = incident.plan, kinds = incident.log.map((e) => e.kind), stale = !!plan && kinds.slice(kinds.lastIndexOf("plan")).some((k) => k === "wind" || k === "perimeter" || k === "road");
  return <div className="papprove">
    {failed && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
    {stale && !incident.closed && <p className="pwarn">Durum, plan onaylandıktan sonra değişti (rüzgâr, sınır veya yol). Planı gözden geçirip yeniden onaylayın.</p>}
    {plan && !dirty && <p className="pok" role="status">✓ Plan saat {clock(plan.at)} onaylandı ve kaydedildi. Kimlik doğrulanmadı.</p>}
    <div className="papprove__row">
      {!incident.closed && (!plan || dirty || stale) && <button className="pbtn pbtn--main" disabled={!count || busy} onClick={approve}>{plan ? "Yeniden onayla" : `Planı onayla (${count} iş)`}</button>}
      {plan && !dirty && <button className={stale ? "pbtn" : "pbtn pbtn--main"} onClick={print}>Tek sayfa çıktı al</button>}
    </div>
  </div>;
}

const PLACES_H = "Yakındaki yerleşimler, en yakından uzağa";
function Places({ list }: { list: Near[] }) {
  return <section aria-labelledby="pl-h"><h2 id="pl-h">{PLACES_H}</h2>
    <ol className="pplaces">{list.slice(0, 8).map((p) => <li key={`${p.name}${p.km}`}><strong>{p.name}</strong><span>{distText(p)}</span>
      <span>{people(p)}</span>{p.downwind && <b className="pdown">➤ rüzgâr yönünde</b>}</li>)}</ol></section>;
}

const logText = (e: LogEntry) => ({
  open: () => `Olay açıldı. Rüzgâr: ${windText(e.wind ?? null)}${e.wind?.source === "forecast" ? " (tahmin)" : ""}`, wind: () => `Rüzgâr ${e.wind?.source === "forecast" ? "tahminden kaydedildi" : "elle girildi"}: ${windText(e.wind ?? null)}`,
  perimeter: () => (e.ring ? `Yangın sınırı çizildi: yaklaşık ${num(Math.round(hectares(e.ring)))} hektar` : "Yangın sınırı kaldırıldı"), road: () => `Yol ${e.road!.closed ? "kapatıldı" : "yeniden açıldı"}: ${e.road!.name ?? "adsız yol"}`,
  plan: () => `Plan onaylandı: ${e.items!.filter((i) => i.state === "ok").length} iş`, close: () => "Olay kapatıldı",
})[e.kind]();
function Log({ log }: { log: LogEntry[] }) {
  return <details className="plog"><summary>Kayıtlar ({log.length})</summary><ol>{log.map((e, i) => <li key={i}><time dateTime={e.at}>{clock(e.at)}</time><span>{logText(e)}</span><small>{e.role}, kimlik doğrulanmadı</small></li>)}</ol></details>;
}

function Technical({ info }: { info: MapInfo }) {
  return <details className="ptech"><summary>Kaynaklar ve varsayımlar</summary><ul>
    <li>Boyalı dilim bir yayılma tahmini değildir: rüzgârın ittiği yönün iki yanında 45'er derecelik açıdır.</li>
    <li>Nüfus: Meta HRSL tahmini, en yakın yerleşim adına toplandı. Resmî mahalle nüfusu değildir.</li>
    <li>Konaklayan: Kültür ve Turizm Bakanlığı {info.visitors.year} geceleme sayıları. İlçe toplamı ve ay dağılımı resmîdir ({info.visitors.year} Ağustos ayında Fethiye'de gecede ortalama {num(Math.round(info.visitors.districts.Fethiye / 1000) * 1000)} kişi, ilçenin yıllık payına göre). Mahallelere dağılım, haritadaki konaklama yerlerinden üç ayrı yöntemle tahmin edilir; en küçük ve en büyük sonuca %25 pay eklenir.</li>
    <li>Mesafe, haritadaki yerleşim merkezine ölçülür; dış mahalle evleri daha yakın olabilir. Sınır çizildiyse mesafe sınırdan ölçülür.</li>
    <li>Rüzgâr tahmini: Open-Meteo (CC BY 4.0), yerden 10 m yükseklik. Sunucu yalnız yaklaşık konumu gönderir.</li>
    <li>Yollar ve yer adları: OpenStreetMap ({info.osm_date}). Arazi örtüsü: ESA WorldCover ({info.landcover_date}).</li>
    <li>Yetkiler: Orman Yangınlarıyla Mücadele Yönetmeliği, 5 Eylül 2026.</li>
  </ul></details>;
}

function Legend({ theme, wind }: { theme: Theme; wind: Wind | null }) {
  return <div className="psteps" aria-label="Harita açıklaması">
    <span className="pkey">{hasDir(wind) ? <><i style={{ background: COLORS[theme].fire[2], opacity: 0.6 }} />Rüzgârın ittiği yön</> : wind ? "Rüzgâr çok hafif, yön gösterilmiyor" : "Rüzgâr girilmedi, yön gösterilmiyor"}</span>
    <span className="pkey">Kesik halkalar: {RINGS_KM.join(", ")} km</span></div>;
}

function Layers(p: { info: MapInfo; sat: boolean; setSat: (v: boolean) => void; showLand: boolean; setLand: (v: boolean) => void; shade: boolean; setShade: (v: boolean) => void; facilities: Set<FacilityKey>; setFacilities: (s: Set<FacilityKey>) => void; theme: Theme }) {
  const toggle = (k: FacilityKey) => { const s = new Set(p.facilities); if (!s.delete(k)) s.add(k); p.setFacilities(s); };
  const land = COLORS[p.theme].land;
  return <details className="players"><summary>Katmanlar</summary><div>
    <span className="pseg" role="group" aria-label="Harita görünümü"><button aria-pressed={!p.sat} onClick={() => p.setSat(false)}>Harita</button><button aria-pressed={p.sat} onClick={() => p.setSat(true)}>Uydu</button></span>
    {!p.sat && <><label className="pcheck"><input type="checkbox" checked={p.showLand} onChange={(e) => p.setLand(e.target.checked)} />Arazi örtüsü <small>ESA, {p.info.landcover_date}</small></label>
      {p.showLand && <ul className="pland">{LAND.map((n, i) => <li key={n}><i style={{ background: land[i] }} />{n}</li>)}</ul>}</>}
    <label className="pcheck"><input type="checkbox" checked={p.shade} onChange={(e) => p.setShade(e.target.checked)} />Dağ ve vadi gölgesi</label>
    {FACILITIES.map((f) => <label key={f.key} className="pcheck"><input type="checkbox" checked={p.facilities.has(f.key)} onChange={() => toggle(f.key)} /><b className="pletter">{f.letter}</b>{f.label} <small>{p.info.facilities[f.key].length}, OSM {p.info.osm_date.slice(0, 7)}{f.note ? `, ${f.note}` : ""}</small></label>)}
    <details className="pmissing"><summary>Veri eksik</summary><ul>{missing(p.info).map((m) => <li key={m}>{m}</li>)}</ul></details>
  </div></details>;
}

/** Yalnız yazdırmada görünen tek sayfa: onaylanmış son plan basılır, ekrandaki taslak değil. */
function Sheet({ info, incident, near, air, shot, sat }: { info: MapInfo; incident: Incident; near: Near[]; air: Air; shot: string | null; sat: boolean }) {
  const a = near[0], plan = incident.plan, w = incident.wind, next = nextShift(w, air?.data ?? null);
  return <article className="psheet">
    <p className="psheet__mode">TATBİKAT: gerçek olay değil · prototip, operasyonel kullanım için değildir</p>
    <h1>Yangın {describe(info, [incident.lon, incident.lat])}</h1>
    <p>Kayıt no {incident.id}. Başlangıç {dayClock(incident.started_at)}. Rüzgâr: {windText(w)}{w && (w.source === "forecast" ? ` (tahmin, saat ${clock(w.valid_at!)})` : " (elle girildi)")}. {a && <>En yakın yerleşim: {a.name}, {distText(a)}, {people(a)}{split(a) && ` (${split(a)})`}.</>}</p>
    {next && <p><strong>Saat {clock(next.valid_at)} civarında rüzgâr değişebilir:</strong> {windText(next)} (tahmin).</p>}
    {(incident.ring || incident.roads.length > 0) && <p>{incident.ring && `Çizilen yangın alanı yaklaşık ${num(Math.round(hectares(incident.ring)))} hektar (elle girildi). `}{incident.roads.length > 0 && <strong>Kapalı yollar: {incident.roads.map((r) => r.name ?? "adsız yol").join(", ")}.</strong>}</p>}
    {shot && <img src={shot} alt="Olay haritası" />}
    {hasDir(w) && <p>Boyalı dilim rüzgârın ittiği yöndür, yayılma tahmini değildir. Bu yöndeki yerleşimler: {ahead(near) || "yok"}.</p>}
    <h2>Yapılacaklar</h2>
    <table><thead><tr><th>İş</th><th>Kim</th><th>Yapıldı (saat)</th></tr></thead><tbody>{plan?.items!.filter((t) => t.state === "ok").map((t) => <tr key={t.id}><td>{t.title}</td><td>{t.who}</td><td /></tr>)}</tbody></table>
    <h2>{PLACES_H}</h2>
    <p>{near.slice(0, 8).map((p) => `${p.name} (${distText(p)}, ${people(p)})`).join("; ")}</p>
    <p className="psheet__foot">Kişi sayıları tahmindir: yerleşik nüfus ve {monthName(incident.started_at)} ayında turizm tesislerinde konaklayanlar; ikinci konut, günübirlikçi ve kayıtsız kiralık ev dahil değil (Meta HRSL; Kültür ve Turizm Bakanlığı {info.visitors.year}). Onay: {plan ? dayClock(plan.at) : "yok"}, {plan?.role ?? ""}, kimlik doğrulanmadı. Tahliye kararı kaymakamlığın, söndürme yönetimi orman idaresinindir. Harita: © OpenStreetMap (ODbL), ESA WorldCover 2021, Mapzen/AWS. Rüzgâr tahmini: Open-Meteo{sat ? ", Sentinel-2 cloudless 2024 EOX (CC BY-NC-SA 4.0)" : ""}.</p>
  </article>;
}
