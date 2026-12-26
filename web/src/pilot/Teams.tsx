// Kayıtlı ekipler: göreve ya da yere en yakın boştaki ekip tek dokunuşla atanır. Dış kurumdan yalnız istenir. Ekran kimseye kendiliğinden haber göndermez.
import { useEffect, useRef, useState } from "react";
import { clock, shortKm, teamApi, type Entry, type Incident, type LonLat, type MapInfo } from "./data";
import { kmBearing } from "./geo";
import { NEED, NEXT, STATE, UNIT_TYPES, active, typeOf, unitName, type Duty, type Team, type Unit, type UnitState } from "./units";

export interface Spot { name: string; at: LonLat }
/** Olay ekranının ekip bilgisi. `low`: tsunami uyarısı sürerken bir bölümü alçak kıyıda kalan yer. */
export interface Crew { incident: Incident; teams: Team[]; duty: Map<number, Duty>; spots: Spot[]; busy: boolean; record: (b: Entry) => Promise<boolean>; low: (at: LonLat) => boolean }
export interface Want { own: string[]; ext: string[] }
const newId = () => `e-${Date.now().toString(36)}`;
const kmTo = (t: Team, at: LonLat | null) => (at ? kmBearing([t.lon, t.lat], at).km : null);
export const Example = () => <span className="pexample">örnek</span>;
/** Görev metninde adı geçen yer, yoksa listenin ilki. */
const spotFor = (title: string, spots: Spot[]) => spots.find((s) => title.includes(s.name))?.name ?? spots[0]?.name ?? "";

function Where({ spots, value, set, other, setOther }: { spots: Spot[]; value: string; set: (v: string) => void; other: string; setOther: (v: string) => void }) {
  return <><label className="pfield">Nereye?<select value={value} onChange={(e) => set(e.target.value)}>{spots.map((s) => <option key={s.name}>{s.name}</option>)}<option value="">Başka bir yer</option></select></label>
    {!value && <label className="pfield">Yerin adı<input maxLength={120} value={other} onChange={(e) => setOther(e.target.value)} /></label>}</>;
}
const NoGo = () => <p className="pwarn" role="alert">Buranın bir bölümü alçak kıyıda ve tsunami uyarısı sürüyor. Ekibi yüksekte bekletin, alçak kıyıya sokmayın.</p>;

/** Bir görev ya da yer için ekip seçme kutusu: uygun türdekiler yakından uzağa, kalanı kapalı listede. */
export function Assign({ crew, want, title, task, place, close }: { crew: Crew; want: Want; title: string; task: string | null; place?: Spot; close: () => void }) {
  const { teams, duty, busy, record, low } = crew, spots = place && !crew.spots.some((s) => s.name === place.name) ? [place, ...crew.spots] : crew.spots;
  const [to, setTo] = useState(place?.name ?? spotFor(title, spots)), [other, setOther] = useState(""), [counts, setCounts] = useState<Record<string, number>>({}), [sent, setSent] = useState<string | null>(null);
  const at = spots.find((s) => s.name === to)?.at ?? null, name = to || other.trim(), shore = !!at && low(at);
  const near = (l: Team[]) => [...l].sort((a, b) => (kmTo(a, at) ?? 0) - (kmTo(b, at) ?? 0) || a.id - b.id);
  const fit = teams.filter((t) => want.own.includes(t.type)), free = near(fit.filter((t) => !duty.has(t.id))), away = fit.filter((t) => duty.has(t.id)), rest = near(teams.filter((t) => !fit.includes(t) && !duty.has(t.id)));
  const send = async (t: Team) => { if (await record({ kind: "unit", unit: { id: newId(), type: t.type, owner: typeOf(t.type).owner, count: 1, place: name, task, state: "ready", team: t.id } })) setSent(`${t.name} görevlendirildi: ${name}. Ekibi arayıp haber verin.`); };
  const ask = async (type: string) => { if (await record({ kind: "unit", unit: { id: newId(), type, owner: typeOf(type).owner, count: counts[type] ?? 1, place: name, task, state: "asked" } })) setSent(`${typeOf(type).label} istendi olarak yazıldı: ${name}.`); };
  const row = (t: Team) => { const km = kmTo(t, at); return <li key={t.id}><div><b>{t.name} {t.example && <Example />}</b><span>{t.place}{km == null ? "" : km < 0.5 ? ", aynı yerde" : `, kuş uçuşu ${shortKm(km)}`}</span></div>
    <button type="button" className="pbtn pbtn--s pbtn--main" aria-label={`${t.name} ekibini görevlendir`} disabled={busy || !name} onClick={() => send(t)}>Görevlendir</button></li>; };
  return <div className="passign"><Where spots={spots} value={to} set={setTo} other={other} setOther={setOther} />
    {sent && <p className="pok" role="status">✓ {sent}</p>}
    {shore && <NoGo />}
    {want.own.length > 0 && <><h4>Boştaki belediye ekipleri</h4>
      {free.length ? <ul className="proute">{free.slice(0, 4).map(row)}</ul> : <p>{fit.length ? "Uygun ekiplerin hepsi görevde." : "Bu iş için kayıtlı ekip yok."}</p>}
      {free.length > 4 && <details><summary>Uygun diğer ekipler ({free.length - 4})</summary><ul className="proute">{free.slice(4).map(row)}</ul></details>}
      {away.length > 0 && <p className="pnote">Görevde: {away.map((t) => `${t.name} (${duty.get(t.id)!.unit.place})`).join(", ")}</p>}</>}
    {want.ext.length > 0 && <><h4>Dış kurumdan iste</h4><p className="pnote">Aracı o kurum gönderir. Önce arayın, sonra buraya yazın.</p>
      <ul className="proute">{want.ext.map((k) => { const n = counts[k] ?? 1, set = (v: number) => setCounts({ ...counts, [k]: v }); return <li key={k}><div><b>{typeOf(k).label}</b><span>{typeOf(k).owner}</span></div>
        <span className="pask"><button type="button" aria-label="Azalt" disabled={n < 2} onClick={() => set(n - 1)}>−</button><output>{n}</output><button type="button" aria-label="Artır" disabled={n > 98} onClick={() => set(n + 1)}>+</button>
          <button type="button" className="pbtn pbtn--s" aria-label={`${typeOf(k).label} istendi yaz`} disabled={busy || !name} onClick={() => ask(k)}>İstendi</button></span></li>; })}</ul></>}
    {want.own.length > 0 && rest.length > 0 && <details><summary>Başka türden ekip seç ({rest.length})</summary><ul className="proute">{rest.map(row)}</ul></details>}
    <button type="button" className="pbtn pbtn--s" onClick={close}>Tamam</button></div>;
}

/** Görevdeki ekip: durumu ve sıradaki adım. Zamana karşı tatbikatta ekipler kendiliğinden ilerler, düğme gösterilmez. */
export function UnitLine({ u, crew, late }: { u: Unit; crew: Crew; late?: number }) {
  const drill = !!crew.incident.drill, next = drill ? undefined : NEXT[u.state], set = (state: UnitState) => { const { at: _, ...rest } = u; void crew.record({ kind: "unit", unit: { ...rest, state } }); };
  const need = crew.incident.help.find((h) => h.id === u.id);
  return <li className="punitl" data-state={u.state}><div><b>{unitName(u)}</b><span>{u.place}: {STATE[u.state].toLocaleLowerCase("tr")}{u.at && `, ${clock(u.at)}`}</span>{need && active(u) && <strong className="perr">Destek istiyor: {NEED[need.need].toLocaleLowerCase("tr")}</strong>}{late != null && <strong className="perr">{late} dakikadır yanıt yok, yeniden arayın</strong>}</div>
    {!crew.incident.closed && active(u) && <span className="punitl__act">{(u.state === "ready" || (u.state === "asked" && !drill)) && <button type="button" className="plink" disabled={crew.busy} onClick={() => set("cancelled")}>{u.state === "asked" ? "Verilemedi" : "İptal"}</button>}
      {next && <button type="button" className="pbtn pbtn--s" disabled={crew.busy} onClick={() => set(next[1])}>{next[0]}</button>}</span>}</li>;
}

/** Boştaki ekibi elle bir göreve ve yere gönderme. */
export function SendTeam({ team, crew, tasks, close }: { team: Team; crew: Crew; tasks: { id: string; title: string; units?: string[] }[]; close: () => void }) {
  const [task, setTask] = useState(tasks.find((t) => t.units?.includes(team.type))?.id ?? ""), title = (id: string) => tasks.find((t) => t.id === id)?.title ?? "";
  const [to, setTo] = useState(() => spotFor(title(task), crew.spots)), [other, setOther] = useState("");
  const at = crew.spots.find((s) => s.name === to)?.at ?? null, shore = !!at && crew.low(at), place = to || other.trim();
  return <form className="passign" onSubmit={async (e) => { e.preventDefault(); if (await crew.record({ kind: "unit", unit: { id: newId(), type: team.type, owner: typeOf(team.type).owner, count: 1, place, task: task || null, state: "ready", team: team.id } })) close(); }}>
    <label className="pfield">Hangi görev için?<select value={task} onChange={(e) => { setTask(e.target.value); if (e.target.value) setTo(spotFor(title(e.target.value), crew.spots)); }}><option value="">Belirtme</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
    <Where spots={crew.spots} value={to} set={setTo} other={other} setOther={setOther} />{shore && <NoGo />}
    <div className="pdialog__end"><button type="button" className="pbtn pbtn--s" onClick={close}>Vazgeç</button><button className="pbtn pbtn--s pbtn--main" disabled={crew.busy || !place}>Görevlendir</button></div></form>;
}

const OWN_TYPES = UNIT_TYPES.filter((t) => !t.ext);
export const byOwner = (l: Team[]) => { const m = new Map<string, Team[]>(); for (const t of l) { const o = typeOf(t.type).owner; m.set(o, [...(m.get(o) ?? []), t]); } return [...m]; };

/** Belediyenin ekip listesi: olay yokken hazırlanır, olay sırasında da açılabilir. */
export function TeamsDialog({ info, teams, set, duty, onClose }: { info: MapInfo; teams: Team[]; set: (l: Team[]) => void; duty: Map<number, Duty>; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [form, setForm] = useState<Team | "new" | null>(null), [ask, setAsk] = useState(false), [error, setError] = useState<string | null>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const run = async (work: Promise<Team[]>, text: string) => { setError(null); try { set(await work); return true; } catch { setError(text); return false; } };
  const samples = teams.filter((t) => t.example).length, sample = samples > 0;
  return <dialog ref={box} className="psources pteams" aria-labelledby="tm-h" onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }}><div>
    <header><h1 id="tm-h">Ekipler ve araçlar</h1><button className="pbtn" onClick={() => box.current?.close()}>Kapat</button></header>
    {sample && <div className="pwarn"><p><b>{samples} kayıt örnektir</b>, belediyenin gerçek listesi değildir. Düzelttiğiniz kayıt gerçek sayılır.</p>
      {ask ? <span className="pteams__ask">Boştaki bütün örnekler kaldırılsın mı? <button type="button" className="pbtn pbtn--s" autoFocus onClick={() => setAsk(false)}>Vazgeç</button> <button type="button" className="pbtn pbtn--s pbtn--main" onClick={() => void run(teamApi.clear(), "Örnekler kaldırılamadı, yeniden deneyin.").then(() => setAsk(false))}>Kaldır</button></span>
        : <button type="button" className="plink" onClick={() => setAsk(true)}>Örnekleri kaldır</button>}</div>}
    {error && <p className="perr" role="alert">{error}</p>}
    {form ? <TeamForm key={form === "new" ? "new" : form.id} info={info} team={form === "new" ? null : form} cancel={() => setForm(null)}
      save={async (t) => { if (await run(form === "new" ? teamApi.add(t) : teamApi.change(form.id, t), "Kaydedilemedi. Bu ad kullanılıyor olabilir.")) setForm(null); }} />
      : <button className="pbtn pbtn--main pteams__add" onClick={() => { setError(null); setForm("new"); }}>+ Ekip veya araç ekle</button>}
    {!teams.length && <p>Kayıtlı ekip yok.</p>}
    {byOwner(teams).map(([o, l]) => <section key={o}><h2>{o} ({l.length})</h2><ul className="proute">{l.map((t) => { const d = duty.get(t.id); return <li key={t.id}><div><b>{t.name} {t.example && <Example />}</b><span>{typeOf(t.type).label}, {t.place}{d && <>. <b>Görevde:</b> {d.unit.place}</>}</span></div>
      <span className="punitl__act"><button type="button" className="plink" aria-label={`Düzelt: ${t.name}`} onClick={() => { setError(null); setForm(t); box.current?.scrollTo({ top: 0 }); }}>Düzelt</button>{!d && <button type="button" className="plink" aria-label={`Kaldır: ${t.name}`} onClick={() => void run(teamApi.remove(t.id), "Kaldırılamadı, yeniden deneyin.")}>Kaldır</button>}</span></li>; })}</ul></section>)}
  </div></dialog>;
}

function TeamForm({ info, team, save, cancel }: { info: MapInfo; team: Team | null; save: (t: Omit<Team, "id" | "example">) => void; cancel: () => void }) {
  const list = (d: string) => info.places.filter((p) => p[4] === d && p[5] != null).sort((a, b) => a[0].localeCompare(b[0], "tr"));
  const mine = team && info.places.find((p) => p[0] === team.place && Math.abs(p[2] - team.lon) < 1e-4 && Math.abs(p[3] - team.lat) < 1e-4);
  const [type, setType] = useState(team?.type ?? OWN_TYPES[0].key), [name, setName] = useState(team?.name ?? ""), [district, setDistrict] = useState(mine?.[4] ?? "Fethiye");
  const spots = list(district), [key, setKey] = useState(mine ? `${mine[2]},${mine[3]}` : ""), spot = spots.find((p) => `${p[2]},${p[3]}` === key);
  return <form className="pcard pteamf" onSubmit={(e) => { e.preventDefault(); if (spot) save({ type, name: name.trim(), place: spot[0], lon: spot[2], lat: spot[3] }); }}>
    <label className="pfield">Türü<select autoFocus value={type} onChange={(e) => setType(e.target.value)}>{OWN_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label} ({t.owner})</option>)}</select></label>
    <label className="pfield">Adı<input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Zabıta 5" /></label>
    <label className="pfield">İlçe<select value={district} onChange={(e) => { setDistrict(e.target.value); setKey(""); }}>{info.districts.map((d) => d.name).sort((a, b) => a.localeCompare(b, "tr")).map((d) => <option key={d}>{d}</option>)}</select></label>
    <label className="pfield">Beklediği yer<select required value={key} onChange={(e) => setKey(e.target.value)}><option value="">Seçin</option>{spots.map((p) => <option key={`${p[2]},${p[3]}`} value={`${p[2]},${p[3]}`}>{p[0]}</option>)}</select></label>
    <p className="pnote">Kişi adı, telefon ve plaka yazmayın.</p>
    <div className="pdialog__end"><button type="button" className="pbtn" onClick={cancel}>Vazgeç</button><button className="pbtn pbtn--main" disabled={!name.trim() || !spot}>Kaydet</button></div></form>;
}
