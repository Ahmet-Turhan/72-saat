// Saha ekranı (/saha): telefonda tek elle kullanılır. Belediye birimi kendi işlerini görür ve yanıtlar; muhtar mahallesini anlatır. Konum ve kişi bilgisi alınmaz.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, deptApi, loadInfo, phoneApi, type Entry, type Incident, type LonLat, type MapInfo } from "./data";
import { Hood } from "./FieldHood";
import type { Hazard } from "./FieldParts";
import { DeptHome, Job } from "./FieldUnit";
import { DEPTS, UNIT_TYPES, jobsOf, type Dept, type DeptState, type Duty, type Owner } from "./units";
import "./pilot.css";
import "./field.css";

const nop = () => {};
/** Gönderilmeyi bekleyen bildirim ekranda hemen görünür; `told` boş olduğu için masaya ulaşmadığı yazılır. */
function withWaiting(i: Incident, list: Waiting[]): Incident {
  let { reports, hoods } = i;
  for (const { id, body: b } of list) if (id === i.id) {
    if (b.kind === "report") reports = [...reports.filter((r) => r.id !== b.report.id), ...(b.report.open ? [{ ...b.report, role: b.role, answer: reports.find((r) => r.id === b.report.id)?.answer }] : [])];
    if (b.kind === "hood") hoods = [...hoods.filter((h) => h.id !== b.hood.id), { ...b.hood, role: b.role }];
  }
  return reports === i.reports && hoods === i.hoods ? i : { ...i, reports, hoods };
}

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
  return { list, waiting: list.length, note, send: (w: Waiting) => { setNote(null); put([...box.current, w]); void flush(); } };
}

/** Adres çubuğu hangi ekranın açık olduğunu tutar: telefonun kendi geri tuşu da ekrandaki "Geri" gibi çalışır. */
interface View { dept: Dept | null; job: string | null; at: LonLat | null; hazard: Hazard | null; pick: number | null; edit: string | null }
const HAZARD: Record<string, Hazard> = { deprem: "earthquake", yangin: "wildfire", sel: "flood" }, wordOf = (h: Hazard) => Object.keys(HAZARD).find((k) => HAZARD[k] === h)!;
function readView(): View {
  const q = new URLSearchParams(location.search), d = q.get("birim") as Dept, at = (q.get("yer") ?? "").split(",").map(Number);
  return { dept: DEPTS.includes(d) ? d : null, job: q.get("is"), at: at.length === 2 && at.every((v) => v > 0) ? (at as LonLat) : null, hazard: HAZARD[q.get("afet") ?? ""] ?? null, pick: Number(q.get("olay")) || null, edit: q.get("bildirim") };
}
const urlOf = (v: Partial<View>) => { const q = new URLSearchParams(); if (v.dept) q.set("birim", v.dept); if (v.job) q.set("is", v.job); if (v.at) q.set("yer", v.at.join()); if (v.hazard) q.set("afet", wordOf(v.hazard)); if (v.pick) q.set("olay", String(v.pick)); if (v.edit) q.set("bildirim", v.edit); const s = q.toString(); return s ? `/saha?${s}` : "/saha"; };
function useView() {
  const [view, setView] = useState(readView);
  useEffect(() => { const f = () => { setView(readView()); scrollTo({ top: 0 }); }; addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  const go = (v: Partial<View>, replace = false) => { if (replace) history.replaceState(history.state, "", urlOf(v)); else history.pushState({ in: true }, "", urlOf(v)); setView(readView()); scrollTo({ top: 0 }); };
  const up = (): Partial<View> => (view.edit ? { ...view, edit: null } : view.pick ? { ...view, pick: null } : view.job ? { dept: view.dept } : view.hazard ? { at: view.at } : {});
  const back = () => { if (history.state?.in) history.back(); else { history.replaceState(null, "", urlOf(up())); setView(readView()); scrollTo({ top: 0 }); } };
  return { view, go, back, inside: !!(view.dept || view.at) };
}

export default function Field() {
  const [info, setInfo] = useState<MapInfo | null>(null), [depts, setDepts] = useState<DeptState[]>([]), [incidents, setIncidents] = useState<Incident[]>([]);
  const { view, go, back, inside } = useView(), [state, setState] = useState<"load" | "ok" | "lost" | "pin">("load"), [desk, setDesk] = useState(false);
  const load = useCallback(() => Promise.all([api.list(), deptApi.list()]).then(([l, t]) => { setIncidents((v) => (JSON.stringify(v) === JSON.stringify(l) ? v : l)); setDepts((v) => (JSON.stringify(v) === JSON.stringify(t) ? v : t)); setState("ok"); }).catch((e) => setState((s) => (/: 401$/.test(String(e.message)) ? "pin" : s === "load" || s === "pin" ? s : "lost"))), []);
  useEffect(() => { loadInfo().then(setInfo).catch(nop); phoneApi.get().then(() => setDesk(true)).catch(nop); void load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);
  const out = useOutbox((r) => setIncidents((v) => v.map((i) => (i.id === r.id ? r : i))));
  const open = useMemo(() => incidents.filter((i) => !i.closed).map((i) => withWaiting(i, out.list)), [incidents, out.list]), jobs = useMemo(() => jobsOf(open), [open]);
  const p = view.at && info ? info.places.find((x) => x[2] === view.at![0] && x[3] === view.at![1]) ?? null : null, place = p && { name: p[0], at: [p[2], p[3]] as LonLat, district: p[4] };
  const inc = view.job ? open.find((i) => i.units.some((u) => u.id === view.job)) : undefined, unit = inc?.units.find((u) => u.id === view.job && u.owner === view.dept), sending = out.waiting > 0;
  return <div className="pilot pfield2" data-mode={open.length ? "drill" : "none"}>
    <header className="pf__top"><div>{inside ? <button type="button" className="pf__back" onClick={back}><span aria-hidden="true">‹</span> Geri</button> : desk && <a className="pf__back" href="/?don"><span aria-hidden="true">‹</span> Masaya dön</a>}<strong>{view.dept ?? (place ? `${place.name} muhtarlığı` : "72 Saat saha")}</strong></div>{open.length > 0 ? <span className="pmode">TATBİKAT</span> : <span className="pproto">Prototip</span>}</header>
    {state === "lost" && <p className="pwarn" role="alert">Masaya ulaşılamıyor. Görünen bilgi eski olabilir, yazdıklarınız bağlantı gelince gönderilir.</p>}
    {sending && state !== "ok" && <p className="pwarn" role="status">{out.waiting} kayıt gönderilmeyi bekliyor.</p>}
    {out.note && <p className="pwarn" role="alert">{out.note}</p>}
    <main>{state === "pin" ? <Pin onIn={() => { setState("load"); void load(); }} /> : !info || state === "load" ? <p>Yükleniyor…</p>
      : view.dept && view.job ? (inc && unit ? <Job key={unit.id} info={info} unit={unit} incident={inc} sending={sending} send={(body) => out.send({ id: inc.id, body })} back={back} edit={view.edit} openEdit={(id, replace) => go({ dept: view.dept, job: view.job, edit: id }, replace)} /> : <section className="pf__idle"><h1>Bu iş artık açık değil</h1><button type="button" className="pbtn" onClick={back}>İş listesine dön</button></section>)
      : view.dept ? <DeptHome dept={view.dept} state={depts.find((d) => d.name === view.dept)} setDepts={setDepts} incidents={open} openJob={(id) => go({ dept: view.dept, job: id })} />
      : place ? <Hood info={info} place={place} incidents={open} hazard={view.hazard} pick={view.pick} edit={view.edit} go={(v, replace) => go({ at: place.at, ...v }, replace)} back={back} send={(id, body) => out.send({ id, body })} />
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
