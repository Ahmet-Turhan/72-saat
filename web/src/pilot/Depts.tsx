// Birimler: iş müdürlüğe iletilir, hangi ekibin gideceğini birimin koordinatörü seçer. Dış kurumdan yalnız istenir. Ekran kimseye kendiliğinden haber göndermez.
import { useEffect, useRef, useState } from "react";
import { clock, dayClock, deptApi, type Entry, type Incident, type LonLat } from "./data";
import { DEPTS, NEED, UNIT_TYPES, active, answerText, isExt, lackText, nextOf, readyText, stateText, stockText, typeOf, unitName, type Dept, type DeptState, type Duty, type Owner, type Unit, type UnitState } from "./units";

export interface Spot { name: string; at: LonLat }
/** Olay ekranının birim bilgisi. `low`: tsunami uyarısı sürerken bir bölümü alçak kıyıda kalan yer. */
export interface Crew { incident: Incident; depts: DeptState[]; jobs: Map<Owner, Duty[]>; spots: Spot[]; busy: boolean; record: (b: Entry) => Promise<boolean>; low: (at: LonLat) => boolean }
export interface Want { own: string[]; ext: string[] }
const newId = () => `e-${Date.now().toString(36)}`;
/** Görev metninde adı geçen yer, yoksa listenin ilki. */
const spotFor = (title: string, spots: Spot[]) => spots.find((s) => title.includes(s.name))?.name ?? spots[0]?.name ?? "";
export const BAD_NOTE = /(?:\d[\s().-]*){10,}/;
export const NOTE_HINT = "Kişi adı, telefon ve kimlik numarası yazmayın.";
/** Birimin bildirdiği hazırlık ve süren işleri. */
export const loadText = (d: DeptState | undefined, jobs: Duty[] | undefined) => [readyText(d), jobs?.length ? `${jobs.length} işi sürüyor` : ""].filter(Boolean).join(", ");
/** Birimin araçları, eksiği, beklediği yer ve notu: bildirdiyse. */
export const Has = ({ d }: { d: DeptState | undefined }) => <>{stockText(d) && <span>{stockText(d)}</span>}{lackText(d) && <strong className="perr">{lackText(d)}</strong>}{d?.base && <span>Bekledikleri yer: {d.base}</span>}{d?.note && <span>Notu: {d.note}</span>}</>;

function Where({ spots, value, set, other, setOther }: { spots: Spot[]; value: string; set: (v: string) => void; other: string; setOther: (v: string) => void }) {
  return <><label className="pfield">Nereye?<select value={value} onChange={(e) => set(e.target.value)}>{spots.map((s) => <option key={s.name}>{s.name}</option>)}<option value="">Başka bir yer</option></select></label>
    {!value && <label className="pfield">Yerin adı<input maxLength={120} value={other} onChange={(e) => setOther(e.target.value)} /></label>}</>;
}
const NoteField = ({ value, set }: { value: string; set: (v: string) => void }) => <label className="pfield">Birime not (isteğe bağlı)<input maxLength={300} value={value} onChange={(e) => set(e.target.value)} placeholder="Ana caddeyi iki yönden kapatın" />{BAD_NOTE.test(value) && <span className="perr" role="alert">{NOTE_HINT}</span>}</label>;
const NoGo = () => <p className="pwarn" role="alert">Buranın bir bölümü alçak kıyıda ve tsunami uyarısı sürüyor. Ekipler yüksekte beklesin, alçak kıyıya girmesin.</p>;

/** Bir görev ya da yer için birime iletme kutusu: uygun birimler üstte, kalanı kapalı listede. */
export function Assign({ crew, want, title, task, place, close }: { crew: Crew; want: Want; title: string; task: string | null; place?: Spot; close: () => void }) {
  const { incident, depts, jobs, busy, record, low } = crew, spots = place && !crew.spots.some((s) => s.name === place.name) ? [place, ...crew.spots] : crew.spots;
  const [to, setTo] = useState(place?.name ?? spotFor(title, spots)), [other, setOther] = useState(""), [note, setNote] = useState(""), [counts, setCounts] = useState<Record<string, number>>({}), [sent, setSent] = useState<string | null>(null);
  const at = spots.find((s) => s.name === to)?.at ?? null, name = to || other.trim(), shore = !!at && low(at), bad = BAD_NOTE.test(note);
  const rest = UNIT_TYPES.filter((t) => !t.ext && !want.own.includes(t.key)).map((t) => t.key);
  const send = async (type: string) => { const { owner } = typeOf(type); if (await record({ kind: "unit", unit: { id: newId(), type, owner, count: 1, place: name, task, state: "asked", note: note.trim() || null } })) { setSent(`${owner} için yazıldı: ${name}. ${incident.drill ? "Tatbikatta birim kendiliğinden yanıtlar." : "Koordinatörü arayın; saha ekranı açıksa oradan da yanıtlar."}`); setNote(""); } };
  const ask = async (type: string) => { if (await record({ kind: "unit", unit: { id: newId(), type, owner: typeOf(type).owner, count: counts[type] ?? 1, place: name, task, state: "asked", note: note.trim() || null } })) setSent(`${typeOf(type).label} istendi olarak yazıldı: ${name}.`); };
  const row = (k: string) => { const t = typeOf(k), here = incident.units.some((u) => active(u) && u.type === k && u.place === name), d = depts.find((x) => x.name === t.owner), load = [loadText(d, jobs.get(t.owner)), stockText(d), lackText(d)].filter(Boolean).join(". "); return <li key={k}><div><b>{t.owner}</b><span>{t.label}{load && <><br />{load}</>}{here && <b>. Burada işi var</b>}</span></div>
    <button type="button" className="pbtn pbtn--s pbtn--main" aria-label={`${t.owner} birimine ilet: ${t.label}`} disabled={busy || !name || bad} onClick={() => send(k)}>İlet</button></li>; };
  return <div className="passign"><Where spots={spots} value={to} set={setTo} other={other} setOther={setOther} /><NoteField value={note} set={setNote} />
    {sent && <p className="pok" role="status">✓ {sent}</p>}
    {shore && <NoGo />}
    {want.own.length > 0 && <><h4>Belediye birimi</h4><ul className="proute">{want.own.map(row)}</ul></>}
    {want.ext.length > 0 && <><h4>Dış kurumdan iste</h4><p className="pnote">Aracı o kurum gönderir. Önce arayın, sonra buraya yazın.</p>
      <ul className="proute">{want.ext.map((k) => { const n = counts[k] ?? 1, set = (v: number) => setCounts({ ...counts, [k]: v }); return <li key={k}><div><b>{typeOf(k).label}</b><span>{typeOf(k).owner}</span></div>
        <span className="pask"><button type="button" aria-label="Azalt" disabled={n < 2} onClick={() => set(n - 1)}>−</button><output>{n}</output><button type="button" aria-label="Artır" disabled={n > 98} onClick={() => set(n + 1)}>+</button>
          <button type="button" className="pbtn pbtn--s" aria-label={`${typeOf(k).label} istendi yaz`} disabled={busy || !name || bad} onClick={() => ask(k)}>İstendi</button></span></li>; })}</ul></>}
    {want.own.length > 0 && <details><summary>Başka birim seç</summary><ul className="proute">{rest.map(row)}</ul></details>}
    <button type="button" className="pbtn pbtn--s" onClick={close}>Tamam</button></div>;
}

/** Bir birimin işi: durumu, yanıtı ve sıradaki adım. Zamana karşı tatbikatta birimler kendiliğinden ilerler, düğme gösterilmez. */
export function UnitLine({ u, crew, late }: { u: Unit; crew: Crew; late?: number }) {
  const drill = !!crew.incident.drill, ext = isExt(u), next = drill ? undefined : nextOf(u), set = (state: UnitState, reply?: string) => { const { at: _, ...rest } = u; void crew.record({ kind: "unit", unit: { ...rest, state, ...(reply && { reply }) } }); };
  const need = crew.incident.help.find((h) => h.id === u.id);
  return <li className="punitl" data-state={u.state}><div><b>{unitName(u)}</b><span>{u.place}: {stateText(u).toLocaleLowerCase("tr")}{u.at && `, ${clock(u.at)}`}</span>{!ext && !u.name && <span>{typeOf(u.type).label}</span>}{answerText(u) && <span>{answerText(u)}</span>}{u.note && <span>Not: {u.note}</span>}{u.reply && <span>Yanıtı: <b>{u.reply}</b></span>}
    {need && active(u) && <strong className="perr">Destek istiyor: {NEED[need.need].toLocaleLowerCase("tr")}</strong>}{late != null && <strong className="perr">{late} dakikadır yanıt yok, yeniden arayın</strong>}</div>
    {!crew.incident.closed && active(u) && <span className="punitl__act">{(u.state === "ready" || u.state === "asked") && !(drill && ext) && <button type="button" className="plink" disabled={crew.busy} onClick={() => set("cancelled")}>{ext ? "Verilemedi" : "Geri çek"}</button>}
      {!drill && !ext && u.state === "asked" && <button type="button" className="plink" disabled={crew.busy} onClick={() => set("cancelled", "Telefonda yapamayacağını söyledi")}>Yapamıyor</button>}
      {next && <button type="button" className="pbtn pbtn--s" disabled={crew.busy} onClick={() => set(next[1])}>{next[0]}</button>}</span>}</li>;
}

/** Seçilen birime iş yazma: hangi iş, hangi görev, nereye. */
export function SendJob({ dept, crew, tasks, close }: { dept: Dept; crew: Crew; tasks: { id: string; title: string; units?: string[] }[]; close: () => void }) {
  const types = UNIT_TYPES.filter((t) => t.owner === dept), fits = (id: string) => tasks.find((t) => t.id === id)?.units?.find((k) => types.some((t) => t.key === k));
  const [task, setTask] = useState(tasks.find((t) => fits(t.id))?.id ?? ""), [type, setType] = useState(fits(task) ?? types[0].key), title = (id: string) => tasks.find((t) => t.id === id)?.title ?? "";
  const [to, setTo] = useState(() => spotFor(title(task), crew.spots)), [other, setOther] = useState(""), [note, setNote] = useState("");
  const at = crew.spots.find((s) => s.name === to)?.at ?? null, shore = !!at && crew.low(at), place = to || other.trim();
  return <form className="passign" onSubmit={async (e) => { e.preventDefault(); if (await crew.record({ kind: "unit", unit: { id: newId(), type, owner: dept, count: 1, place, task: task || null, state: "asked", note: note.trim() || null } })) close(); }}>
    {types.length > 1 && <label className="pfield">Ne isteniyor?<select value={type} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>}
    <label className="pfield">Hangi görev için?<select value={task} onChange={(e) => { setTask(e.target.value); setType(fits(e.target.value) ?? type); if (e.target.value) setTo(spotFor(title(e.target.value), crew.spots)); }}><option value="">Belirtme</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
    <Where spots={crew.spots} value={to} set={setTo} other={other} setOther={setOther} />{shore && <NoGo />}<NoteField value={note} set={setNote} />
    <div className="pdialog__end"><button type="button" className="pbtn pbtn--s" onClick={close}>Vazgeç</button><button className="pbtn pbtn--s pbtn--main" disabled={crew.busy || !place || BAD_NOTE.test(note)}>İlet</button></div></form>;
}

/** Belediyenin araç parkı: Fethiye Belediyesi 2025 Faaliyet Raporu, Tablo 1.3. */
const FLEET: [string, number][] = [["İş makinesi", 53], ["Yük taşıma aracı", 62], ["Çöp toplama ve cenaze aracı", 52], ["Otomobil", 31], ["Yolcu taşıma aracı", 9], ["Motosiklet", 40]];
export function DeptsDialog({ depts, set, jobs, onClose }: { depts: DeptState[]; set: (l: DeptState[]) => void; jobs: Map<Owner, Duty[]>; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [error, setError] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => { box.current?.showModal(); }, []);
  const save = async (name: Dept, ready: number | null) => { setBusy(true); setError(false); try { set(await deptApi.set({ name, ready })); } catch { setError(true); } setBusy(false); };
  return <dialog ref={box} className="psources pteams" aria-labelledby="tm-h" onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }}><div>
    <header><h1 id="tm-h">Birimler ve araçlar</h1><button className="pbtn" onClick={() => box.current?.close()}>Kapat</button></header>
    <p>Masa işi birime iletir. Hangi ekibin gideceğini birimin koordinatörü seçer ve yanıtlar. Durumunu saha ekranından birim yazar; ekip sayısını telefonda söylediyse buradan girebilirsiniz.</p>
    {error && <p className="perr" role="alert">Kaydedilemedi, yeniden deneyin.</p>}
    <ul className="proute pdepts">{DEPTS.map((n) => { const d = depts.find((x) => x.name === n), l = jobs.get(n) ?? []; return <li key={n}><div><b>{n}</b><span>{UNIT_TYPES.filter((t) => t.owner === n).map((t) => t.label).join("; ")}</span>{l.length > 0 && <span><b>Süren iş:</b> {l.map((j) => j.unit.place).join(", ")}</span>}{readyText(d) && <span><b>{readyText(d)}</b></span>}<Has d={d} />{d?.at && <span>{dayClock(d.at)} bildirildi</span>}</div>
      <span className="pask" role="group" aria-label={`${n}, hazır ekip`}><button type="button" aria-label="Azalt" disabled={busy || d?.ready == null} onClick={() => void save(n, d!.ready! > 0 ? d!.ready! - 1 : null)}>−</button><output>{d?.ready ?? "?"}</output><button type="button" aria-label="Artır" disabled={busy || (d?.ready ?? 0) > 98} onClick={() => void save(n, d?.ready == null ? 1 : d.ready + 1)}>+</button></span></li>; })}</ul>
    <section><h2>Belediyenin araç parkı</h2><dl className="pfleet">{FLEET.map(([k, n]) => <div key={k}><dt>{n}</dt><dd>{k}</dd></div>)}</dl>
      <p className="pnote">Fethiye Belediyesi 2025 Faaliyet Raporu. Araçların hangi birimde olduğu raporda yazmıyor. Raporun toplamı 258, satırların toplamı 270.</p></section>
  </div></dialog>;
}
