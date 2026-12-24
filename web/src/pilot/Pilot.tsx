// Muğla pilotu: harita ortada, sıralı bilgi yanda. Her kayıt sunucudaki günlüğe yazılır.
import type { Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useState } from "react";
import "./pilot.css";
import {
  DUTIES, FACILITIES, NEAR_KM, WIND_OPTIONS, api, clock, dayClock, describe, dirIn, inside, loadInfo, missing, nearby, num, people, proposeTasks, windFrom, windTo,
  type FacilityKey, type Incident, type LogEntry, type LonLat, type MapInfo, type Near, type PlanItem, type Task, type Wind,
} from "./data";
import PilotMap, { MUGLA } from "./PilotMap";
import { COLORS, LAND, RINGS_KM, fireBounds, type Theme } from "./style";

interface Item extends Omit<Task, "why" | "alt"> { why?: string; alt?: string; state: "ok" | "off"; edited: boolean }
type WindIn = Omit<Wind, "source"> | null;
type Phase = "list" | "placing" | "confirm" | "open";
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
  const tips = proposeTasks([i.lon, i.lat], i.wind, near);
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

  useEffect(() => { Promise.all([loadInfo(), api.list()]).then(([i, l]) => { setInfo(i); setIncidents(l); }).catch(() => setError("load")); }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const u = q();
    u.set("tema", theme === "dark" ? "koyu" : "acik");
    history.replaceState(null, "", `?${u}`);
  }, [theme]);

  const incident = phase === "open" ? incidents.find((i) => i.id === current) ?? null : null;
  const near = useMemo(() => (info && incident ? nearby(info, [incident.lon, incident.lat], incident.wind) : []), [info, incident]);
  const fire = useMemo(() => {
    const point: LonLat | null = incident ? [incident.lon, incident.lat] : phase === "confirm" ? draft : null;
    return point && { point, wind: incident?.wind ?? null };
  }, [incident, draft, phase]);
  const others = useMemo(() => incidents.filter((i) => !i.closed && i.id !== incident?.id).map((i): LonLat => [i.lon, i.lat]), [incidents, incident]);

  useEffect(() => {
    if (!map || !incident) return;
    map.fitBounds(fireBounds({ point: [incident.lon, incident.lat], wind: incident.wind }), { padding: { top: 56, right: 48, bottom: 72, left: 24 }, duration: 700 });
    // kaynak satırı başlangıçta açık görünür; olay sırasında (i) düğmesine toplanır
    const a = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
    a?.classList.remove("maplibregl-compact-show"); a?.removeAttribute("open");
  }, [map, incident?.id, incident?.wind]); // eslint-disable-line react-hooks/exhaustive-deps

  const onPick = useCallback((p: LonLat, zoom: number, water: boolean) => {
    if (phase !== "placing" || !info) return;
    if (!inside(info.province, p)) { setHint("Burası Muğla sınırı dışında. İl içinde bir yere dokunun."); return; }
    if (zoom < PICK_ZOOM) { setHint("Yakınlaştırdım. Şimdi tam yerine dokunun."); map?.easeTo({ center: p, zoom: 12.5, duration: 600 }); return; }
    if (water) { setHint("Burası su. Yangının karadaki yerine dokunun."); return; }
    setHint(null); setDraft(p); setPhase("confirm");
  }, [phase, info, map]);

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
    setCurrent(i.id); setItems(itemsOf(i, nearby(info!, [i.lon, i.lat], i.wind))); setDirty(false); setError(null); setPhase("open");
  };
  const toList = () => { setPhase("list"); setCurrent(null); setDraft(null); setHint(null); setError(null); map?.fitBounds(MUGLA, { duration: 600 }); };
  const start = async (startedAt: string, wind: WindIn) => {
    const r = await save(() => api.open({ mode: "drill", lon: draft![0], lat: draft![1], started_at: new Date(startedAt).toISOString(), wind }));
    if (r) show(r);
  };
  const changeWind = async (wind: WindIn) => {
    const r = await save(() => api.add(incident!.id, { kind: "wind", wind }));
    if (r && !r.plan && !dirty) setItems(itemsOf(r, nearby(info!, [r.lon, r.lat], r.wind)));  // elle düzeltilen işler ezilmez
    return !!r;
  };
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
        <div className={phase === "placing" ? "pmapwrap pmapwrap--placing" : "pmapwrap"}>
          <PilotMap theme={theme} info={info} sat={sat} showLand={showLand} shade={shade} facilities={facilities} fire={fire} others={others} onPick={onPick} onReady={setMap} />
          <div className="pleft">
            {!incident && <Search info={info} onGo={(p) => map?.easeTo({ center: p, zoom: 13, duration: 700 })} />}
            <Layers info={info} sat={sat} setSat={setSat} showLand={showLand} setLand={setLand} shade={shade} setShade={setShade} facilities={facilities} setFacilities={setFacilities} theme={theme} />
          </div>
          {phase === "placing" && <div className="pplace" role="status">
            <p><strong>Yangının yerine dokunun.</strong> {hint ?? "Yaklaşık yer yeterli."}</p>
            <button className="pbtn" onClick={toList}>Vazgeç</button>
          </div>}
          {incident && <Legend theme={theme} wind={incident.wind} />}
        </div>
        <aside className="pside">
          {incident ? <>
            <button className="plink pback" onClick={toList}>← Olay listesi</button>
            <Summary info={info} incident={incident} near={near} changeWind={changeWind} busy={busy} />
            <Tasks key={incident.id} incident={incident} items={items} dirty={dirty} edit={edit} />
            <Places list={near} />
            <Log log={incident.log} />
            <Technical info={info} />
            {!incident.closed && <button className="pbtn" disabled={busy} onClick={close}>Olayı kapat</button>}
            <Approve incident={incident} count={items.filter((t) => t.state === "ok").length} dirty={dirty} busy={busy} failed={error === "save"} approve={approve} print={print} />
          </> : <List info={info} incidents={incidents} placing={phase === "placing"} onStart={() => { setHint(null); setPhase("placing"); window.scrollTo({ top: 0 }); }} onOpen={show} />}
        </aside>
      </div>
      {phase === "confirm" && draft && <Confirm where={describe(info, draft)} busy={busy} failed={error === "save"} onStart={start} onCancel={toList} />}
      {incident && <Sheet info={info} incident={incident} near={near} shot={shot} sat={sat} />}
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
    <label className="pfield">Rüzgâr nereden esiyor?<select value={deg} onChange={(e) => set(e.target.value, kmh)}><option value="">Bilmiyorum</option>{WIND_OPTIONS.map((o) => <option key={o.deg} value={o.deg}>{o.label}</option>)}</select></label>
    {deg !== "" && <label className="pfield">Hızı (km/saat)<input type="number" inputMode="numeric" required min={0} max={200} value={kmh} onChange={(e) => set(deg, e.target.value)} /></label>}
  </>;
}
const windOf = (deg: string, kmh: string): WindIn => (deg === "" ? null : { from_deg: Number(deg), kmh: Number(kmh) });

function Confirm({ where, busy, failed, onStart, onCancel }: { where: string; busy: boolean; failed: boolean; onStart: (at: string, w: WindIn) => void; onCancel: () => void }) {
  const [at, setAt] = useState(() => localInput(new Date()));
  const [w, setW] = useState({ deg: "", kmh: "" });
  return <div className="pdialog" role="dialog" aria-modal="true" aria-labelledby="cf-h" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
    <form onSubmit={(e) => { e.preventDefault(); onStart(at, windOf(w.deg, w.kmh)); }}>
      <h2 id="cf-h">Yangın {where}</h2>
      <label className="pfield">Ne zaman başladı?<input type="datetime-local" required autoFocus max={localInput(new Date())} value={at} onChange={(e) => setAt(e.target.value)} /></label>
      <WindFields {...w} set={(deg, kmh) => setW({ deg, kmh })} />
      <p className="pwarn">Bu bir tatbikat kaydı olur. Gerçek olay, giriş ve yetki eklenene kadar açılamaz. Gerçek yangında 112'yi arayın.</p>
      {failed && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
      <div className="pdialog__end"><button type="button" className="pbtn" onClick={onCancel}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy}>Tatbikatı başlat</button></div>
    </form>
  </div>;
}

const title = (i: Incident, near: Near[]) => [i.wind ? `Rüzgâr yangını ${windTo(i.wind)} itiyor` : "Rüzgâr bilinmiyor", near[0] ? `en yakın yerleşim ${near[0].name}` : `${NEAR_KM} km içinde yerleşim yok`].join(", ");
const windText = (w: Wind | null) => (w ? `${windFrom(w)}, ${num(w.kmh)} km/sa` : "veri eksik");
const ahead = (near: Near[]) => near.filter((p) => p.downwind).slice(0, 3).map((p) => p.name).join(", ");

function Summary({ info, incident, near, changeWind, busy }: { info: MapInfo; incident: Incident; near: Near[]; changeWind: (w: WindIn) => Promise<boolean>; busy: boolean }) {
  const [form, setForm] = useState<{ deg: string; kmh: string } | null>(null);
  const w = incident.wind;
  return <section className="psum" aria-labelledby="sum-h">
    <h1 id="sum-h">{title(incident, near)}</h1>
    <p className="psum__lead">Yangın {describe(info, [incident.lon, incident.lat])}. Başlangıç: {dayClock(incident.started_at)}. {w && <>Rüzgârın ittiği yönde: <strong>{ahead(near) || `${NEAR_KM} km içinde yerleşim yok`}</strong>.</>}</p>
    <dl className="pfacts">
      {near[0] && <div><dt>{near[0].name} çevresinde yaşayan</dt><dd>{people(near[0].pop)}</dd>{near[0].pop != null && <Src k="forecast" />}</div>}
      <div><dt>Rüzgâr</dt><dd>{windText(w)}</dd>{w && <Src k="manual" />}
        {!incident.closed && !form && <button className="plink" onClick={() => setForm({ deg: w ? String(Math.round(w.from_deg / 45) * 45 % 360) : "", kmh: w ? String(w.kmh) : "" })}>{w ? "Rüzgârı değiştir" : "Rüzgârı gir"}</button>}</div>
    </dl>
    {form && <form className="pwind" onSubmit={async (e) => { e.preventDefault(); if (await changeWind(windOf(form.deg, form.kmh))) setForm(null); }}>
      <WindFields {...form} set={(deg, kmh) => setForm({ deg, kmh })} />
      <div className="pdialog__end"><button type="button" className="pbtn" onClick={() => setForm(null)}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy}>Kaydet</button></div></form>}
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
  const plan = incident.plan, kinds = incident.log.map((e) => e.kind), stale = !!plan && kinds.lastIndexOf("wind") > kinds.lastIndexOf("plan");
  return <div className="papprove">
    {failed && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
    {stale && !incident.closed && <p className="pwarn">Rüzgâr, plan onaylandıktan sonra değişti. Planı gözden geçirip yeniden onaylayın.</p>}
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
    <ol className="pplaces">{list.slice(0, 8).map((p) => <li key={`${p.name}${p.km}`}><strong>{p.name}</strong><span>yangının {num(p.km)} km {dirIn(p.deg)}</span>
      <span>{people(p.pop)}</span>{p.downwind && <b className="pdown">➤ rüzgâr yönünde</b>}</li>)}</ol></section>;
}

const logText = (e: LogEntry) => ({
  open: () => `Olay açıldı. Rüzgâr: ${windText(e.wind ?? null)}`, wind: () => `Rüzgâr girildi: ${windText(e.wind ?? null)}`,
  plan: () => `Plan onaylandı: ${e.items!.filter((i) => i.state === "ok").length} iş`, close: () => "Olay kapatıldı",
})[e.kind]();
function Log({ log }: { log: LogEntry[] }) {
  return <details className="plog"><summary>Kayıtlar ({log.length})</summary><ol>{log.map((e, i) => <li key={i}><time dateTime={e.at}>{clock(e.at)}</time><span>{logText(e)}</span><small>{e.role}, kimlik doğrulanmadı</small></li>)}</ol></details>;
}

function Technical({ info }: { info: MapInfo }) {
  return <details className="ptech"><summary>Kaynaklar ve varsayımlar</summary><ul>
    <li>Boyalı dilim bir yayılma tahmini değildir: rüzgârın ittiği yönün iki yanında 45'er derecelik açıdır.</li>
    <li>Nüfus: Meta HRSL tahmini, en yakın yerleşim adına toplandı. Resmî mahalle nüfusu değildir, turistleri içermez.</li>
    <li>Mesafe, haritadaki yerleşim merkezine ölçülür; dış mahalle evleri daha yakın olabilir.</li>
    <li>Yollar ve yer adları: OpenStreetMap ({info.osm_date}). Arazi örtüsü: ESA WorldCover ({info.landcover_date}).</li>
    <li>Yetkiler: Orman Yangınlarıyla Mücadele Yönetmeliği, 5 Eylül 2026.</li>
  </ul></details>;
}

function Legend({ theme, wind }: { theme: Theme; wind: Wind | null }) {
  return <div className="psteps" aria-label="Harita açıklaması">
    <span className="pkey">{wind ? <><i style={{ background: COLORS[theme].fire[2], opacity: 0.6 }} />Rüzgârın ittiği yön</> : "Rüzgâr girilmedi, yön gösterilmiyor"}</span>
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
function Sheet({ info, incident, near, shot, sat }: { info: MapInfo; incident: Incident; near: Near[]; shot: string | null; sat: boolean }) {
  const a = near[0], plan = incident.plan;
  return <article className="psheet">
    <p className="psheet__mode">TATBİKAT: gerçek olay değil · prototip, operasyonel kullanım için değildir</p>
    <h1>Yangın {describe(info, [incident.lon, incident.lat])}</h1>
    <p>Kayıt no {incident.id}. Başlangıç {dayClock(incident.started_at)}. Rüzgâr: {windText(incident.wind)}{incident.wind && " (elle girildi)"}. {a && <>En yakın yerleşim: {a.name}, {num(a.km)} km, {people(a.pop)}.</>}</p>
    {shot && <img src={shot} alt="Olay haritası" />}
    {incident.wind && <p>Boyalı dilim rüzgârın ittiği yöndür, yayılma tahmini değildir. Bu yöndeki yerleşimler: {ahead(near) || "yok"}.</p>}
    <h2>Yapılacaklar</h2>
    <table><thead><tr><th>İş</th><th>Kim</th><th>Yapıldı (saat)</th></tr></thead><tbody>{plan?.items!.filter((t) => t.state === "ok").map((t) => <tr key={t.id}><td>{t.title}</td><td>{t.who}</td><td /></tr>)}</tbody></table>
    <h2>{PLACES_H}</h2>
    <p>{near.slice(0, 8).map((p) => `${p.name} (${num(p.km)} km, yangının ${dirIn(p.deg)}, ${people(p.pop)})`).join("; ")}</p>
    <p className="psheet__foot">Onay: {plan ? dayClock(plan.at) : "yok"}, {plan?.role ?? ""}, kimlik doğrulanmadı. Tahliye kararı kaymakamlığın, söndürme yönetimi orman idaresinindir. Harita: © OpenStreetMap, OpenMapTiles, ESA WorldCover 2021, Mapzen/AWS{sat ? ", Sentinel-2 cloudless 2024 EOX (CC BY-NC-SA 4.0)" : ""}.</p>
  </article>;
}
