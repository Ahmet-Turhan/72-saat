// Saha ekranı (/saha): telefonda tek elle kullanılır. Belediye birimi kendi işlerini görür ve yanıtlar; muhtar mahallesini anlatır. Konum ve kişi bilgisi alınmaz.
import type { Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, clock, deptApi, loadInfo, nearby, phoneApi, roadNames, shortKm, type Entry, type Hood as HoodData, type HoodNeed, type Incident, type LonLat, type MapInfo, type Report, type ReportKind, type Told, type Works } from "./data";
import { BAD_NOTE, NOTE_HINT } from "./Depts";
import { HOOD_NEED, hoodText } from "./Inbox";
import { onCoast } from "./coast";
import { kmBearing } from "./geo";
import { MarkIcon } from "./marks";
import PilotMap from "./PilotMap";
import { KIND, factsOf, magText, placeId } from "./quakeLogic";
import { OFFICIAL, areaName, isListed, nearestArea } from "./readiness";
import { DEPTS, NEED, UNIT_TYPES, active, isExt, jobsOf, nextOf, stateText, typeOf, unitName, type Dept, type DeptState, type Duty, type HelpNeed, type Owner, type Unit } from "./units";
import "./pilot.css";
import "./field.css";

const SEES: Record<Incident["hazard"], ReportKind[]> = { wildfire: ["fire", "smoke", "trapped"], earthquake: ["collapse", "trapped", "fire"], flood: ["flooded", "trapped", "landslide"] };
const SAY: Record<ReportKind, string> = { ...KIND, trapped: "Mahsur kalan var", flooded: "Su bastı", fire: "Yangın var", smoke: "Yoğun duman var", ok: "Sorun yok" };
/** Göreve giderken bilinmesi gerekenler: görev listesindeki uyarılarla aynı. */
const CARE: Record<Incident["hazard"], string> = { earthquake: "Hasarlı binaya girmeyin, artçı deprem olabilir.", flood: "Su altındaki yola ve dere geçişine girmeyin.", wildfire: "Yangın amirinin talimatına uyun, duman yönünde durmayın." };
const TITLE: Record<Incident["hazard"], string> = { earthquake: "Deprem", flood: "Sel ve heyelan", wildfire: "Orman yangını" };
const STEP: Record<string, string> = { ready: "Yola çıktık", enroute: "Vardık", onscene: "İşimiz bitti" };
const NONE: never[] = [], NO_KEYS = new Set<never>(), nop = () => {};

interface Waiting { id: number; body: Entry }
/** Gönderilemeyen kayıt telefonda bekler, bağlantı gelince sırayla gönderilir. */
function useOutbox(onSaved: (i: Incident) => void) {
  const KEY = "saha-bekleyen", [list, setList] = useState<Waiting[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } });
  const [note, setNote] = useState<string | null>(null), going = useRef(false), box = useRef(list), saved = useRef(onSaved);
  saved.current = onSaved;
  const put = (l: Waiting[]) => { box.current = l; setList(l); try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* depolama kapalıysa yalnız bellekte bekler */ } };
  const flush = useCallback(async () => {
    if (going.current) return;
    going.current = true;
    try {
      while (box.current.length) {
        const w = box.current[0];
        try { saved.current(await api.add(w.id, w.body)); }
        catch (e) {
          if (!/: 4(?!01|29)\d\d$/.test(String((e as Error).message))) return;   // bağlantı yok, sunucu hatası ya da PIN gerekiyor: beklesin
          setNote("Masa bu kaydı almadı: görev değişmiş, bitmiş ya da tatbikat duraklatılmış olabilir.");
        }
        put(box.current.slice(1));
      }
    } finally { going.current = false; }
  }, []);
  useEffect(() => { void flush(); const t = setInterval(() => void flush(), 4000); addEventListener("online", flush); return () => { clearInterval(t); removeEventListener("online", flush); }; }, [flush]);
  return { waiting: list.length, note, send: (w: Waiting) => { setNote(null); put([...box.current, w]); void flush(); } };
}

/** Adres çubuğu hangi ekranın açık olduğunu tutar: telefonun kendi geri tuşu da ekrandaki "Geri" gibi çalışır. */
interface View { dept: Dept | null; job: string | null; at: LonLat | null; edit: string | null }
function readView(): View {
  const q = new URLSearchParams(location.search), d = q.get("birim") as Dept, at = (q.get("yer") ?? "").split(",").map(Number);
  return { dept: DEPTS.includes(d) ? d : null, job: q.get("is"), at: at.length === 2 && at.every((v) => v > 0) ? (at as LonLat) : null, edit: q.get("bildirim") };
}
const urlOf = (v: Partial<View>) => { const q = new URLSearchParams(); if (v.dept) q.set("birim", v.dept); if (v.job) q.set("is", v.job); if (v.at) q.set("yer", v.at.join()); if (v.edit) q.set("bildirim", v.edit); const s = q.toString(); return s ? `/saha?${s}` : "/saha"; };
function useView() {
  const [view, setView] = useState(readView);
  useEffect(() => { const f = () => { setView(readView()); scrollTo({ top: 0 }); }; addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  const go = (v: Partial<View>) => { history.pushState({ in: true }, "", urlOf(v)); setView(readView()); scrollTo({ top: 0 }); };
  const up = (): Partial<View> => (view.job ? { dept: view.dept } : view.edit ? { at: view.at } : {});
  const back = () => { if (history.state?.in) history.back(); else { history.replaceState(null, "", urlOf(up())); setView(readView()); scrollTo({ top: 0 }); } };
  return { view, go, back, inside: !!(view.dept || view.at) };
}

export default function Field() {
  const [info, setInfo] = useState<MapInfo | null>(null), [depts, setDepts] = useState<DeptState[]>([]), [incidents, setIncidents] = useState<Incident[]>([]);
  const { view, go, back, inside } = useView(), [state, setState] = useState<"load" | "ok" | "lost" | "pin">("load"), [desk, setDesk] = useState(false);
  const load = useCallback(() => Promise.all([api.list(), deptApi.list()]).then(([l, t]) => { setIncidents((v) => (JSON.stringify(v) === JSON.stringify(l) ? v : l)); setDepts((v) => (JSON.stringify(v) === JSON.stringify(t) ? v : t)); setState("ok"); }).catch((e) => setState((s) => (/: 401$/.test(String(e.message)) ? "pin" : s === "load" || s === "pin" ? s : "lost"))), []);
  useEffect(() => { loadInfo().then(setInfo).catch(nop); phoneApi.get().then(() => setDesk(true)).catch(nop); void load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);
  const out = useOutbox((r) => setIncidents((v) => v.map((i) => (i.id === r.id ? r : i))));
  const open = useMemo(() => incidents.filter((i) => !i.closed), [incidents]), jobs = useMemo(() => jobsOf(open), [open]);
  const p = view.at && info ? info.places.find((x) => x[2] === view.at![0] && x[3] === view.at![1]) ?? null : null, place = p && { name: p[0], at: [p[2], p[3]] as LonLat, district: p[4] };
  const inc = view.job ? open.find((i) => i.units.some((u) => u.id === view.job)) : undefined, unit = inc?.units.find((u) => u.id === view.job && u.owner === view.dept), sending = out.waiting > 0;
  return <div className="pilot pfield2" data-mode={open.length ? "drill" : "none"}>
    <header className="pf__top"><div>{inside ? <button type="button" className="pf__back" onClick={back}><span aria-hidden="true">‹</span> Geri</button> : desk && <a className="pf__back" href="/"><span aria-hidden="true">‹</span> Masaya dön</a>}<strong>{view.dept ?? (place ? `${place.name} muhtarlığı` : "72 Saat saha")}</strong></div>{open.length > 0 ? <span className="pmode">TATBİKAT</span> : <span className="pproto">Prototip</span>}</header>
    {state === "lost" && <p className="pwarn" role="alert">Masaya ulaşılamıyor. Görünen bilgi eski olabilir, yazdıklarınız bağlantı gelince gönderilir.</p>}
    {sending && state !== "ok" && <p className="pwarn" role="status">{out.waiting} kayıt gönderilmeyi bekliyor.</p>}
    {out.note && <p className="pwarn" role="alert">{out.note}</p>}
    <main>{state === "pin" ? <Pin onIn={() => { setState("load"); void load(); }} /> : !info || state === "load" ? <p>Yükleniyor…</p>
      : view.dept && view.job ? (inc && unit ? <Job key={unit.id} info={info} unit={unit} incident={inc} sending={sending} send={(body) => out.send({ id: inc.id, body })} back={back} /> : <section className="pf__idle"><h1>Bu iş artık açık değil</h1><button type="button" className="pbtn" onClick={back}>İş listesine dön</button></section>)
      : view.dept ? <DeptHome dept={view.dept} state={depts.find((d) => d.name === view.dept)} setDepts={setDepts} incidents={open} openJob={(id) => go({ dept: view.dept, job: id })} />
      : place ? <Hood info={info} place={place} incidents={open} sending={sending} edit={view.edit} openEdit={(id) => go({ at: place.at, edit: id })} back={back} send={(id, body) => out.send({ id, body })} />
      : <Who info={info} jobs={jobs} go={go} />}</main>
  </div>;
}

/** Telefonla girişte masadaki altı haneli PIN istenir. */
function Pin({ onIn }: { onIn: () => void }) {
  const [pin, setPin] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const enter = async () => {
    setBusy(true); setError(null);
    try { await phoneApi.login(pin); onIn(); }
    catch (e) { const m = String((e as Error).message); setPin(""); setError(/: 403$/.test(m) ? "PIN yanlış. Masadaki PIN'e yeniden bakın." : /: 429$/.test(m) ? "Çok fazla deneme oldu. Bir dakika bekleyip yeniden deneyin." : "Masaya ulaşılamadı. Telefon girişi kapatılmış olabilir."); setBusy(false); }
  };
  return <form className="pf__pin" onSubmit={(e) => { e.preventDefault(); void enter(); }}><h1><label htmlFor="pin">Masadaki PIN'i yazın</label></h1>
    <input id="pin" inputMode="numeric" autoComplete="off" autoFocus maxLength={6} value={pin} aria-describedby={error ? "pin-e" : undefined} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} />
    {error && <p id="pin-e" className="perr" role="alert">{error}</p>}
    <button className="pbtn pbtn--main" disabled={busy || pin.length < 6}>{busy ? "Bakılıyor…" : "Gir"}</button></form>;
}

function Who({ info, jobs, go }: { info: MapInfo; jobs: Map<Owner, Duty[]>; go: (v: Partial<View>) => void }) {
  const [tab, setTab] = useState<"dept" | "head">("dept"), [district, setDistrict] = useState("Fethiye"), [find, setFind] = useState("");
  const low = (s: string) => s.toLocaleLowerCase("tr"), list = info.places.filter((p) => p[4] === district && p[5] != null && low(p[0]).includes(low(find.trim()))).sort((a, b) => a[0].localeCompare(b[0], "tr"));
  return <section className="pf__who"><h1>Siz kimsiniz?</h1>
    <div className="pseg3 pseg3--two" role="group" aria-label="Görev türü"><button type="button" aria-pressed={tab === "dept"} onClick={() => setTab("dept")}>Belediye birimi</button><button type="button" aria-pressed={tab === "head"} onClick={() => setTab("head")}>Muhtar</button></div>
    {tab === "dept" ? <ul>{[...DEPTS].sort((a, b) => (jobs.get(b)?.length ?? 0) - (jobs.get(a)?.length ?? 0)).map((d) => { const n = jobs.get(d)?.length ?? 0; return <li key={d}><button type="button" onClick={() => go({ dept: d })}><b>{d}</b><span>{UNIT_TYPES.filter((t) => t.owner === d).map((t) => t.label).join("; ")}</span>{n > 0 && <em>{n} iş</em>}</button></li>; })}</ul>
      : <><label className="pfield">İlçe<select value={district} onChange={(e) => setDistrict(e.target.value)}>{info.districts.map((d) => d.name).sort((a, b) => a.localeCompare(b, "tr")).map((d) => <option key={d}>{d}</option>)}</select></label>
        <label className="pfield">Mahalle ara<input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Kayaköy" /></label>
        {list.length ? <ul>{list.map((p) => <li key={`${p[2]},${p[3]}`}><button type="button" onClick={() => go({ at: [p[2], p[3]] })}><b>{p[0]}</b></button></li>)}</ul> : <p>Bu adla mahalle bulunamadı.</p>}</>}
  </section>;
}

/** Birimin işleri: yanıt bekleyenler önce. */
function DeptHome({ dept, state: d, setDepts, incidents, openJob }: { dept: Dept; state: DeptState | undefined; setDepts: (l: DeptState[]) => void; incidents: Incident[]; openJob: (id: string) => void }) {
  const [failed, setFailed] = useState(false), ready = d?.ready ?? null, list = incidents.flatMap((i) => i.units.filter((u) => u.owner === dept && !isExt(u)).map((u) => ({ u, i })));
  const live = list.filter(({ u }) => active(u)).sort((a, b) => Number(b.u.state === "asked") - Number(a.u.state === "asked")), past = list.filter(({ u }) => !active(u));
  const fresh = live.filter(({ u }) => u.state === "asked").length;
  useEffect(() => { if (fresh) navigator.vibrate?.(200); }, [fresh]);   // yeni iş: telefon destekliyorsa kısa titreşim
  const set = async (n: number | null) => { setFailed(false); try { setDepts(await deptApi.set({ name: dept, ready: n, note: d?.note ?? null })); } catch { setFailed(true); } };
  const row = ({ u, i }: { u: Unit; i: Incident }) => <li key={u.id}><button type="button" onClick={() => openJob(u.id)}><b>{u.place}</b><span>{typeOf(u.type).label}. {TITLE[i.hazard]}{u.at && `, ${clock(u.at)}`}</span><em data-state={u.state}>{u.state === "asked" ? "Yanıtlayın" : stateText(u)}</em></button></li>;
  return <section className="pf__who"><h1>{live.length ? (fresh ? `${fresh} iş yanıtınızı bekliyor` : `${live.length} işiniz sürüyor`) : "Şu an işiniz yok"}</h1>
    {live.length ? <ul>{live.map(row)}</ul> : <p>Bu sayfayı açık tutun. Masa iş iletince burada görünür.</p>}
    <div className="pf__ready"><div><b>Hazır ekip sayınız</b><span>{ready == null ? "Masaya bildirmediniz" : "Masa bu sayıyı görüyor"}</span></div><span className="pask"><button type="button" aria-label="Azalt" disabled={ready == null} onClick={() => void set(ready! > 0 ? ready! - 1 : null)}>−</button><output>{ready ?? "?"}</output><button type="button" aria-label="Artır" disabled={(ready ?? 0) > 98} onClick={() => void set(ready == null ? 1 : ready + 1)}>+</button></span></div>
    {failed && <p className="perr" role="alert">Kaydedilemedi, yeniden deneyin.</p>}
    {past.length > 0 && <details><summary>Biten ve yapılamayan işler ({past.length})</summary><ul>{past.map(({ u }) => <li key={u.id} className="pf__past"><b>{u.place}</b><span>{stateText(u)}{u.reply ? `: ${u.reply}` : ""}{u.at && `, ${clock(u.at)}`}</span></li>)}</ul></details>}
  </section>;
}

/** Yer adının konumu: bildirimin yeri, yoksa aynı adlı yerleşimin olaya en yakını. */
function siteOf(info: MapInfo, i: Incident, name: string): { at: LonLat; hood: boolean } | null {
  const r = i.reports.find((x) => x.place === name), c: LonLat = [i.lon, i.lat];
  const p = info.places.filter((x) => x[0] === name && (!i.district || x[4] === i.district)).sort((a, b) => kmBearing(c, [a[2], a[3]]).km - kmBearing(c, [b[2], b[3]]).km)[0];
  return p ? { at: [p[2], p[3]], hood: true } : r ? { at: r.at, hood: false } : null;
}
/** Bildirimin kimliği: yerleşimin durumu tek kayıttır; başka türden ikinci bildirim ayrı işaret olur. */
function reportOf(i: Incident, name: string, site: { at: LonLat; hood: boolean }, kind: ReportKind): Entry & { kind: "report" } {
  const own = placeId(site.at), had = i.reports.find((r) => r.id === own), slot = site.hood && (kind === "ok" || !had || had.kind === "unreached" || had.kind === "ok" || had.kind === kind);
  return { kind: "report", report: { id: slot ? own : `f-${kind}-${own.slice(2)}`, at: site.at, place: name, kind, open: true } };
}

function Says({ kinds, incident, name, site, role, sending, send }: { kinds: ReportKind[]; incident: Incident; name: string; site: { at: LonLat; hood: boolean }; role: string; sending: boolean; send: (b: Entry) => void }) {
  const here = incident.reports.filter((r) => r.place === name), told = (k: ReportKind) => here.find((r) => r.kind === k);
  return <div className="pf__says">{kinds.map((k) => { const r = told(k); return <button key={k} type="button" data-k={k} aria-pressed={!!r} disabled={sending || !!r} onClick={() => send({ ...reportOf(incident, name, site, k), role })}><MarkIcon k={k} /><b>{SAY[k]}</b>{r && <small>masada</small>}</button>; })}</div>;
}
/** Küçük harita: yalnız gösterir ya da (`onPick`) yer seçtirir. */
function Mini({ info, incident: i, at, name, coast, zoom, onPick }: { info: MapInfo; incident: Incident; at: LonLat; name: string; coast: boolean; zoom: number; onPick?: (p: LonLat) => void }) {
  const [map, setMap] = useState<MlMap | null>(null), key = at.join(), first = useRef(true);
  const pin = useMemo(() => ({ name, at }), [key, name]); // eslint-disable-line react-hooks/exhaustive-deps
  const shock = useMemo(() => ({ at: null, label: "", rings: NONE, reports: onPick ? NONE : i.reports.filter((r) => r.kind !== "ok"), roads: i.roads }), [i, !onPick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!map) return; const a = map.getContainer().querySelector(".maplibregl-ctrl-attrib"); a?.classList.remove("maplibregl-compact-show"); a?.removeAttribute("open");  // kaynaklar (i) düğmesinde
    if (first.current || !onPick) map.jumpTo({ center: at, zoom }); first.current = false; }, [map, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="pf__map" data-pick={onPick ? "1" : undefined}><PilotMap theme="light" info={info} focus={null} sat={false} showLand shade low={false} ground={false} coast={coast} holes={false} facilities={NO_KEYS} fire={null} others={NONE} ahead={NONE} relief={false} exits={null} route={null} own={NONE} shock={shock} areas={NONE} pin={pin} wet={null} lasso={false} onLasso={nop} draft={NONE} onRing={nop} onPick={(p) => onPick?.(p.at)} onReady={setMap} /></div>;
}
const NoteBox = ({ label, value, set, hint }: { label: string; value: string; set: (v: string) => void; hint: string }) => <label className="pfield">{label}<textarea rows={3} maxLength={300} value={value} placeholder={hint} onChange={(e) => set(e.target.value)} /><small className={BAD_NOTE.test(value) ? "perr" : undefined}>{NOTE_HINT}</small></label>;

const CANT = ["Boşta ekibimiz yok", "Araç yok ya da arızalı", "Yol kapalı, ulaşamıyoruz", "Bu iş birimimizin değil"];
function Job({ info, unit: u, incident: i, sending, send, back }: { info: MapInfo; unit: Unit; incident: Incident; sending: boolean; send: (b: Entry) => void; back: () => void }) {
  const role = u.owner, next = nextOf(u), site = useMemo(() => siteOf(info, i, u.place), [info, i, u.place]);
  const [count, setCount] = useState(u.count), [no, setNo] = useState(false), [note, setNote] = useState(""), [write, setWrite] = useState(false);
  const why = i.reports.filter((r) => r.place === u.place && r.kind !== "ok"), hood = i.hoods.find((h) => h.place === u.place), task = u.task ? i.plan?.items?.find((t) => t.id === u.task)?.title : null, shore = !!site && i.shore?.state === "warning" && onCoast(site.at);
  const asked = i.help.find((h) => h.id === u.id), closed = i.roads.filter((r) => r.closed), { at: _, ...rest } = u, bad = BAD_NOTE.test(note);
  const step = (p: Partial<Unit>) => { send({ kind: "unit", unit: { ...rest, ...p }, role }); setNote(""); setNo(false); setWrite(false); };
  return <><section className="pf__job"><p>{typeOf(u.type).label}{u.at && `, ${clock(u.at)}`}</p><h1>{u.place}</h1>
      <p className="pf__why">{why.length > 0 ? why.map((r) => (r.kind === "unreached" ? "Telefonla ulaşılamıyor, gidip bakın" : [SAY[r.kind], factsOf(r)].filter(Boolean).join(", "))).join(". ") : task ?? (u.note ? typeOf(u.type).label : "Masadan bilgi alın")}</p>
      {why.length > 0 && task && <p>{task}</p>}
      {u.note && <q><b>Masanın notu:</b> {u.note}</q>}
      {why.filter((r) => r.note).map((r) => <q key={r.id}><b>{r.role === "Muhtar" ? "Muhtar" : "Bildiren"}:</b> {r.note}</q>)}
      {hood && (hoodText(hood) || hood.note) && <q><b>Mahallenin durumu:</b> {[hoodText(hood), hood.note].filter(Boolean).join(". ")}</q>}
      <p className="pf__state" data-state={u.state}>{{ asked: "Masa yanıtınızı bekliyor", ready: "İşi aldınız", enroute: "Yoldasınız", onscene: "Görev yerindesiniz", done: "İş bitti", cancelled: "Bu iş sizden kalktı" }[u.state]}{u.state !== "asked" && u.count > 1 && `, ${u.count} ekip`}{u.reply && `. Yanıtınız: ${u.reply}`}</p></section>
    {shore && <p className="pf__stop" role="alert"><b>Tsunami uyarısı sürüyor.</b> Alçak kıyıya girmeyin, yüksekte bekleyin. Oradaysanız hemen yükseğe çıkın.</p>}
    <p className="pwarn">{CARE[i.hazard]}{closed.length > 0 && <span><b>Kapalı yol:</b> {roadNames(closed).join(", ")}</span>}</p>
    {site && <Mini info={info} incident={i} at={site.at} name="Görev yeri" coast={shore} zoom={12.5} />}
    {!active(u) ? <button type="button" className="pbtn" onClick={back}>İş listesine dön</button> : u.state !== "asked" && <>
      {site && <section><h2>Orada ne görüyorsunuz?</h2><Says kinds={[...SEES[i.hazard], "ok"]} incident={i} name={u.place} site={site} role={role} sending={sending} send={send} /></section>}
      <section><h2>Destek gerekiyor mu?</h2>
        {asked ? <div className="pf__asked"><p><b>Masadan istendi: {NEED[asked.need]}</b>{asked.at && `, ${clock(asked.at)}`}</p><button type="button" className="pbtn" disabled={sending} onClick={() => send({ kind: "help", help: { id: u.id, need: asked.need, open: false }, role })}>Gerek kalmadı</button></div>
          : <div className="pf__help">{(Object.keys(NEED) as HelpNeed[]).map((k) => <button key={k} type="button" className="pbtn" disabled={sending} onClick={() => send({ kind: "help", help: { id: u.id, need: k, open: true }, role })}>{NEED[k]}</button>)}</div>}</section>
      {write ? <section className="pf__form"><NoteBox label="Masaya not" value={note} set={setNote} hint="Köprüden ağır araç geçemiyor" /><div className="pf__two"><button type="button" className="pbtn" onClick={() => setWrite(false)}>Vazgeç</button><button type="button" className="pbtn pbtn--main" disabled={sending || !note.trim() || bad} onClick={() => step({ reply: note.trim() })}>Gönder</button></div></section> : <button type="button" className="pbtn" onClick={() => setWrite(true)}>Masaya not yaz</button>}</>}
    {u.state === "asked" && (no ? <section className="pf__form"><h2>Neden yapamıyorsunuz?</h2><div className="pf__help">{CANT.map((c) => <button key={c} type="button" className="pbtn" disabled={sending} onClick={() => step({ state: "cancelled", reply: c })}>{c}</button>)}</div>
        <NoteBox label="Başka bir neden" value={note} set={setNote} hint="Ekip Göcek'te, iki saat sonra çıkabilir" /><div className="pf__two"><button type="button" className="pbtn" onClick={() => setNo(false)}>Vazgeç</button><button type="button" className="pbtn pbtn--main" disabled={sending || !note.trim() || bad} onClick={() => step({ state: "cancelled", reply: note.trim() })}>Gönder</button></div></section>
      : <div className="pf__ready"><div><b>Kaç ekip çıkacak?</b><span>Hangi ekibin gideceğini siz seçersiniz</span></div><span className="pask"><button type="button" aria-label="Azalt" disabled={count < 2} onClick={() => setCount(count - 1)}>−</button><output>{count}</output><button type="button" aria-label="Artır" disabled={count > 19} onClick={() => setCount(count + 1)}>+</button></span></div>)}
    {next && !no && <div className="pf__go">{u.state === "asked" && <button type="button" className="pbtn" disabled={sending} onClick={() => setNo(true)}>Yapamıyoruz</button>}<button type="button" className="pbtn pbtn--main" disabled={sending} onClick={() => step(u.state === "asked" ? { state: "ready", count } : { state: next[1] })}>{sending ? "Gönderiliyor…" : u.state === "asked" ? "Alıyoruz" : STEP[u.state] ?? next[0]}</button></div>}</>;
}

/** Bildirimin masadaki durumu: görüldü mü, yanıt geldi mi. */
function Seen({ t }: { t: Told }) {
  return <span className="pf__seen">{t.seen ? <b className="pok">✓ Masa gördü, {clock(t.seen)}</b> : <span>Masaya ulaştı{t.told && `, ${clock(t.told)}`}. Henüz bakılmadı</span>}{t.answer && <span className="pf__answer"><b>Masanın yanıtı ({clock(t.answer.at)}):</b> {t.answer.note}</span>}</span>;
}
const COUNT_ASK: Partial<Record<ReportKind, string>> = { trapped: "Kaç kişi?", collapse: "Kaç bina?" };
const NOTE_ASK: Partial<Record<ReportKind, string>> = { trapped: "İki katlı evin çatısındalar, su yükseliyor", collapse: "Camiye bakan üç katlı bina, girişi kapandı", fire: "Bir ev yanıyor, yandaki depoda tüp var", smoke: "Duman köyün üstüne çöktü", flooded: "Su dizin üstünde, bodrumlar doldu", landslide: "Toprak yolu kapattı, üstteki ev çatladı" };
/** Bildirimin ayrıntıları: hepsi isteğe bağlı, bildirim zaten masaya ulaşmıştır. */
function Details({ info, incident: i, report: r, sending, send, back, another }: { info: MapInfo; incident: Incident; report: Report; sending: boolean; send: (b: Entry) => void; back: () => void; another: () => void }) {
  const [count, setCount] = useState(r.count ?? null), [people, setPeople] = useState(r.people ?? null), [note, setNote] = useState(r.note ?? ""), [at, setAt] = useState(r.at), [drop, setDrop] = useState(false);
  const { told: _t, role: _r, seen: _s, answer: _a, ...rest } = r, bad = BAD_NOTE.test(note), point = r.kind !== "flooded";
  return <section className="pf__form"><div className="pf__job"><p>Masaya ulaştı. Biliyorsanız ayrıntı ekleyin.</p><h1>{SAY[r.kind]}</h1><Seen t={r} /></div>
    {COUNT_ASK[r.kind] && <div className="pf__ready"><div><b>{COUNT_ASK[r.kind]}</b><span>{count == null ? "Bilmiyorsanız boş bırakın" : "Yaklaşık sayı yeterli"}</span></div><span className="pask"><button type="button" aria-label="Azalt" disabled={count == null} onClick={() => setCount(count! > 1 ? count! - 1 : null)}>−</button><output>{count ?? "?"}</output><button type="button" aria-label="Artır" disabled={(count ?? 0) > 98} onClick={() => setCount((count ?? 0) + 1)}>+</button></span></div>}
    {(r.kind === "collapse" || r.kind === "fire" || r.kind === "landslide") && <div><h2>İçeride veya altında insan var mı?</h2><div className="pseg3 pf__seg">{([["yes", "Var"], ["no", "Yok"], ["unknown", "Bilmiyorum"]] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={people === k} onClick={() => setPeople(people === k ? null : k)}>{t}</button>)}</div></div>}
    {point && <div><h2>Tam yeri</h2><p>Haritayı yakınlaştırıp yerine dokunun.</p><Mini info={info} incident={i} at={at} name={SAY[r.kind]} coast={false} zoom={14} onPick={setAt} /></div>}
    <NoteBox label="Not" value={note} set={setNote} hint={NOTE_ASK[r.kind] ?? "Ne gördüğünüzü yazın"} />
    {drop ? <div className="pf__asked" role="alertdialog" aria-label="Bildirimi geri al"><p><b>Bu bildirim masanın listesinden kalksın mı?</b></p><div className="pf__two"><button type="button" className="pbtn" onClick={() => setDrop(false)}>Vazgeç</button><button type="button" className="pbtn pbtn--main" disabled={sending} onClick={() => { send({ kind: "report", report: { ...rest, open: false }, role: "Muhtar" }); back(); }}>Geri al</button></div></div>
      : <div className="pf__links"><button type="button" className="plink" onClick={() => setDrop(true)}>Yanlış bildirdim, geri al</button>{point && <button type="button" className="plink" disabled={sending} onClick={another}>Başka bir yerde daha var</button>}</div>}
    <div className="pf__go"><button type="button" className="pbtn pbtn--main" disabled={sending || bad} onClick={() => { send({ kind: "report", report: { ...rest, at, count, people, note: note.trim() || null }, role: "Muhtar" }); back(); }}>{sending ? "Gönderiliyor…" : "Ayrıntıları gönder"}</button></div></section>;
}

const WORK: ["road" | "water" | "power" | "phone", string][] = [["road", "Mahallenin yolu"], ["water", "Su"], ["power", "Elektrik"], ["phone", "Telefon"]];
/** Mahallenin genel durumu: ne çalışıyor, ne gerekiyor. */
function HoodState({ place, had, sending, send }: { place: Place; had: HoodData | undefined; sending: boolean; send: (b: Entry) => void }) {
  const blank = { road: null, water: null, power: null, phone: null, needs: [] as HoodNeed[], note: "" }, from = had ? { road: had.road, water: had.water, power: had.power, phone: had.phone, needs: had.needs, note: had.note ?? "" } : blank;
  const [v, setV] = useState(from), [open, setOpen] = useState(!had), same = JSON.stringify(v) === JSON.stringify(from), bad = BAD_NOTE.test(v.note);
  if (had && !open) return <section className="pf__form"><h2>Mahallenin durumu</h2><div className="pf__asked pf__asked--calm"><p><b>{hoodText(had) || "Sorun bildirmediniz"}</b></p>{had.note && <q>{had.note}</q>}<Seen t={had} /><button type="button" className="pbtn" onClick={() => { setV(from); setOpen(true); }}>Güncelle</button></div></section>;
  return <section className="pf__form"><h2>Mahallenin durumu</h2>
    <div className="pf__works">{WORK.map(([k, label]) => <div key={k}><span>{label}</span><div className="pseg3 pf__seg" role="group" aria-label={label}>{(["ok", "bad"] as Works[]).map((s) => <button key={s} type="button" aria-pressed={v[k] === s} data-s={s!} onClick={() => setV({ ...v, [k]: v[k] === s ? null : s })}>{s === "ok" ? (k === "road" ? "Açık" : "Var") : k === "road" ? "Kapalı" : "Yok"}</button>)}</div></div>)}</div>
    <h2>Neye ihtiyaç var?</h2><div className="pf__needs">{(Object.keys(HOOD_NEED) as HoodNeed[]).map((k) => <button key={k} type="button" aria-pressed={v.needs.includes(k)} onClick={() => setV({ ...v, needs: v.needs.includes(k) ? v.needs.filter((x) => x !== k) : [...v.needs, k] })}>{HOOD_NEED[k]}</button>)}</div>
    <NoteBox label="Masaya not" value={v.note} set={(note) => setV({ ...v, note })} hint="Üst mahallede yaşlılar evden çıkamıyor, köprünün ayağı oyuldu" />
    <div className={had ? "pf__two" : undefined}>{had && <button type="button" className="pbtn" onClick={() => setOpen(false)}>Vazgeç</button>}<button type="button" className="pbtn pbtn--main pf__send" disabled={sending || bad || same} onClick={() => { send({ kind: "hood", hood: { id: `h-${placeId(place.at).slice(2)}`, at: place.at, place: place.name, ...v, note: v.note.trim() || null }, role: "Muhtar" }); setOpen(false); }}>Durumu gönder</button></div></section>;
}

interface Place { name: string; at: LonLat; district: string | null }
function Hood({ info, place, incidents, sending, edit, openEdit, back, send }: { info: MapInfo; place: Place; incidents: Incident[]; sending: boolean; edit: string | null; openEdit: (id: string) => void; back: () => void; send: (id: number, b: Entry) => void }) {
  const [clear, setClear] = useState<number | null>(null);   // "Sorun yok" sorulan olay
  const mine = incidents.filter((i) => (i.hazard === "wildfire" ? nearby(info, i, i.wind, 15).some((n) => n.at.join() === place.at.join()) : i.district === place.district));
  if (!mine.length) return <section className="pf__idle"><h1>Mahalleniz için açık olay yok</h1><p>Bu sayfayı açık tutun. Olay açılınca ne istendiği burada görünür.</p><p>Acil durumda 112'yi arayın.</p></section>;
  /** Su baskını ve "sorun yok" mahallenin tek kaydıdır; kalanı ayrı işaret olur, birden çok olabilir. */
  const make = (i: Incident, kind: ReportKind): Report => { const own = placeId(place.at); let id = own; if (kind !== "flooded" && kind !== "ok") for (let n = 0; i.log.some((e) => e.report?.id === (id = `f-m${kind}-${own.slice(2)}${n ? `-${n}` : ""}`)); n++); return { id, at: place.at, place: place.name, kind, open: true }; };
  const owner = edit && mine.find((i) => i.reports.some((r) => r.id === edit && r.role === "Muhtar")), found = owner && owner.reports.find((r) => r.id === edit);
  if (edit) return found && owner ? <Details key={`${owner.id}-${found.id}`} info={info} incident={owner} report={found} sending={sending} send={(b) => send(owner.id, b)} back={back} another={() => { const r = make(owner, found.kind); send(owner.id, { kind: "report", report: r, role: "Muhtar" }); back(); }} />
    : <section className="pf__idle"><p>{sending ? "Gönderiliyor…" : "Bu bildirim artık listede değil."}</p><button type="button" className="pbtn" onClick={back}>Mahalleye dön</button></section>;
  return <>{mine.map((i) => {
    const warned = i.shore?.state === "warning", low = warned && onCoast(place.at), coming = i.units.filter((u) => active(u) && u.place === place.name && u.state !== "asked");
    const own = i.reports.filter((r) => r.role === "Muhtar" && r.place === place.name), bad = own.filter((r) => r.kind !== "ok"), fine = own.find((r) => r.kind === "ok"), hood = i.hoods.find((h) => h.place === place.name);
    const area = isListed(place.district) && i.hazard === "earthquake" ? nearestArea(low ? OFFICIAL.filter((a) => a.coast === "high") : warned ? OFFICIAL.filter((a) => a.coast !== "low") : OFFICIAL, place.at) : null;
    const fire = i.hazard === "wildfire" ? nearby(info, i, i.wind, 15).find((n) => n.at.join() === place.at.join()) : null;
    const tell = (k: ReportKind) => { if (fine) send(i.id, { kind: "report", report: { id: fine.id, at: fine.at, place: fine.place, kind: "ok", open: false }, role: "Muhtar" }); send(i.id, { kind: "report", report: make(i, k), role: "Muhtar" }); };
    const allFine = () => { for (const r of bad) if (r.id !== placeId(place.at)) send(i.id, { kind: "report", report: { id: r.id, at: r.at, place: r.place, kind: r.kind, open: false }, role: "Muhtar" }); send(i.id, { kind: "report", report: make(i, "ok"), role: "Muhtar" }); setClear(null); };
    return <div key={i.id} className="pf__hood"><section className="pf__job"><p>{i.hazard === "earthquake" ? `Deprem${i.quake ? `, ${magText(i.quake)}` : ""}` : TITLE[i.hazard]}, {clock(i.started_at)}</p>
        <h1>{fire ? `Yangın ${shortKm(fire.km)} uzakta` : bad.length ? "Bildiriminiz masada" : fine ? "Sorun yok dediniz" : "Mahallenizin durumu nasıl?"}</h1>
        <p>{fire ? (fire.downwind ? "Rüzgâr yangını sizin yönünüze itiyor. Masanın aramasını bekleyin, telefonunuz açık kalsın." : "Telefonunuz açık kalsın, masa arayabilir.") : "Gördüğünüze dokunun, masaya hemen ulaşır. Ayrıntıyı sonra ekleyebilirsiniz."}</p></section>
      {low && <p className="pf__stop" role="alert"><b>Tsunami uyarısı var.</b> Mahallenin alçak kıyıda kalan bölümü yürüyerek yükseğe çıksın. Uyarı resmen kalkmadan dönülmez.</p>}
      <p className="pwarn">Can tehlikesi varsa önce 112'yi arayın.</p>
      {own.length > 0 && <ul className="pf__told">{own.map((r) => <li key={r.id}><MarkIcon k={r.kind} /><div><b>{SAY[r.kind]}</b>{factsOf(r) && <span>{factsOf(r)}</span>}{r.note && <q>{r.note}</q>}<Seen t={r} />{r.kind !== "ok" && <button type="button" className="pbtn pbtn--s" onClick={() => openEdit(r.id)}>{r.note || r.count || r.people ? "Düzelt" : "Ayrıntı ekle"}</button>}</div></li>)}</ul>}
      <section><h2>{bad.length ? "Başka ne var?" : "Ne görüyorsunuz?"}</h2><div className="pf__says">{SEES[i.hazard].filter((k) => !bad.some((r) => r.kind === k)).map((k) => <button key={k} type="button" data-k={k} disabled={sending} onClick={() => tell(k)}><MarkIcon k={k} /><b>{SAY[k]}</b></button>)}
        {!fine && <button type="button" data-k="ok" disabled={sending} onClick={() => (bad.length ? setClear(i.id) : allFine())}><MarkIcon k="ok" /><b>{bad.length ? "Sorun kalmadı" : "Sorun yok"}</b></button>}</div></section>
      {clear === i.id && <div className="pf__asked" role="alertdialog" aria-label="Sorun kalmadı"><p><b>{bad.length} bildiriminiz listeden kalksın mı?</b></p><div className="pf__two"><button type="button" className="pbtn" onClick={() => setClear(null)}>Vazgeç</button><button type="button" className="pbtn pbtn--main" disabled={sending} onClick={allFine}>Evet, sorun kalmadı</button></div></div>}
      {coming.length > 0 && <p className="pf__state" data-state="onscene"><b>Mahalleniz için çalışan:</b> {coming.map((u) => `${unitName(u)} (${stateText(u).toLocaleLowerCase("tr")})`).join(", ")}</p>}
      <HoodState key={hood?.told ?? "yok"} place={place} had={hood} sending={sending} send={(b) => send(i.id, b)} />
      {area && <p><b>{low ? "Yüksekteki toplanma alanı" : "En yakın toplanma alanı"}:</b> {areaName(area.a)}, {shortKm(area.km)}</p>}</div>;
  })}</>;
}
