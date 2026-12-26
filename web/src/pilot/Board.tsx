// Görev ve ekip ekranları. Durumlar sunucudaki günlüğe yazılır; ekran hiçbir kuruma kendiliğinden haber göndermez.
import { useEffect, useState } from "react";
import { clock, shortKm, type Entry, type Incident, type PlanItem } from "./data";
import { kmBearing } from "./geo";
import { PHASES, phaseOf } from "./tasks";
import { wantOf, type Send } from "./alerts";
import { Assign, Example, SendTeam, UnitLine, byOwner, type Crew } from "./Teams";
import { DUTIES, REMIND_MIN, UNIT_TYPES, active, typeOf, type Owner, type Unit } from "./units";

export interface Item extends PlanItem { why?: string; alt?: string; units?: string[] }
type Record = (b: Entry) => Promise<boolean>;
const newId = (p: string) => `${p}-${Date.now().toString(36)}`;

/** Yarım dakikada bir yenilenen saat: "12 dakikadır yanıt yok" yazısı için. */
export function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

export function TaskBoard({ incident, items, dirty, busy, edit, add, record, crew }: { incident: Incident; items: Item[]; dirty: boolean; busy: boolean; edit: (id: string, p: Partial<Item>) => void; add: (t: Item) => void; record: Record; crew: Crew }) {
  const saved = !!incident.plan && !dirty, on = items.filter((t) => t.state === "ok"), done = on.filter((t) => incident.progress[t.id]?.state === "done").length;
  const [own, setOwn] = useState<{ title: string; who: Owner } | null>(null);
  return <section className="ptasks" aria-labelledby="t-h">
    <h2 id="t-h">{saved ? `${on.length} görevden ${done} tanesi bitti` : "Yapılacak görevler"}</h2>
    {saved ? <progress max={on.length} value={done} aria-label="Biten görevler" /> : !incident.closed && <p className="pnote">İstemediğinizin işaretini kaldırın, sonra onaylayın.</p>}
    {PHASES.map((name, p) => { const list = items.filter((t) => phaseOf(t.id) === p); return list.length > 0 && <div key={name}><h3>{name}</h3>
      <ol>{list.map((t) => <TaskCard key={t.id} t={t} incident={incident} saved={saved} busy={busy} edit={edit} record={record} crew={crew} />)}</ol></div>; })}
    {!incident.closed && (own ? <form className="pcard" onSubmit={(e) => { e.preventDefault(); add({ id: newId("ek"), ...own, state: "ok", edited: true }); setOwn(null); }}>
      <label className="pfield">Görev<textarea rows={2} autoFocus required maxLength={300} value={own.title} onChange={(e) => setOwn({ ...own, title: e.target.value })} /></label>
      <Who value={own.who} set={(who) => setOwn({ ...own, who })} />
      <div className="pdialog__end"><button type="button" className="pbtn" onClick={() => setOwn(null)}>Vazgeç</button><button className="pbtn pbtn--main">Ekle</button></div>
    </form> : <button className="pbtn" onClick={() => setOwn({ title: "", who: "Nöbetçi görevli" })}>+ Kendi görevini ekle</button>)}
  </section>;
}
const Who = ({ value, set }: { value: Owner; set: (o: Owner) => void }) => <label className="pfield">Kim yapacak<select value={value} onChange={(e) => set(e.target.value as Owner)}>{DUTIES.map((d) => <option key={d}>{d}</option>)}</select></label>;

function TaskCard({ t, incident, saved, busy, edit, record, crew }: { t: Item; incident: Incident; saved: boolean; busy: boolean; edit: (id: string, p: Partial<Item>) => void; record: Record; crew: Crew }) {
  const [open, setOpen] = useState(false), [editing, setEditing] = useState(false), [pick, setPick] = useState(false), want = wantOf(t.who, t.units, UNIT_TYPES);
  const pr = incident.progress[t.id], state = !saved || t.state === "off" ? t.state : pr?.state ?? "todo", locked = incident.closed;
  const units = incident.units.filter((u) => u.task === t.id && u.state !== "cancelled");
  const mark = (s: "todo" | "doing" | "done") => record({ kind: "task", task: { id: t.id, state: s } });
  return <li className="pcard" data-state={state}>
    {saved || locked ? <span className="ptask__mark" aria-hidden="true">{state === "done" ? "✓" : state === "doing" ? "…" : state === "off" ? "–" : ""}</span>
      : <input type="checkbox" aria-label={`Plana al: ${t.title}`} checked={t.state === "ok"} onChange={(e) => edit(t.id, { state: e.target.checked ? "ok" : "off" })} />}
    <div>
      <p className="ptask__title">{t.title}</p>
      <p className="ptask__who"><b className="pwho">{t.who}</b>{saved && t.state === "off" && "plana alınmadı"}{state === "doing" && `başladı, ${clock(pr!.at)}`}{state === "done" && <span className="pok">bitti, {clock(pr!.at)}</span>}{t.edited && "✎ düzeltildi"}</p>
      {units.length > 0 && <ul className="ptask__units">{units.map((u) => <UnitLine key={u.id} u={u} crew={crew} />)}</ul>}
      <div className="ptask__act">
        {saved && !locked && t.state === "ok" && (state === "todo" ? <button className="pbtn pbtn--s" disabled={busy} onClick={() => mark("doing")}>Başladı</button>
          : state === "doing" ? <button className="pbtn pbtn--s pbtn--main" disabled={busy} onClick={() => mark("done")}>Bitti</button> : <button className="plink" disabled={busy} onClick={() => mark("doing")}>Bitmedi</button>)}
        {!locked && t.state === "ok" && state !== "done" && want.own.length + want.ext.length > 0 && <button className="pbtn pbtn--s" aria-expanded={pick} onClick={() => setPick(!pick)}>{want.own.length ? "Ekip ata" : "Destek iste"}</button>}
        <button className="plink" aria-expanded={open} onClick={() => { setOpen(!open); setEditing(false); }}>{open ? "Kapat" : "Ayrıntı"}</button>
      </div>
      {pick && !locked && <Assign crew={crew} want={want} title={t.title} task={t.id} close={() => setPick(false)} />}
      {open && <div className="ptask__more">
        {t.why && <p>{t.why}</p>}
        {t.alt && !locked && <p>Başka yol: {t.alt}. <button className="plink" onClick={() => edit(t.id, { title: t.alt, alt: t.title, edited: true, state: "ok" })}>Bunu seç</button></p>}
        {!locked && (editing ? <form onSubmit={(e) => { e.preventDefault(); setEditing(false); setOpen(false); }}>
          <label className="pfield">Görev<textarea rows={2} autoFocus required maxLength={300} value={t.title} onChange={(e) => edit(t.id, { title: e.target.value, edited: true, state: "ok" })} /></label>
          <Who value={t.who} set={(who) => edit(t.id, { who, edited: true, state: "ok" })} /><button className="pbtn">Tamam</button></form>
          : <button className="pbtn pbtn--s" onClick={() => setEditing(true)}>Görevi düzelt</button>)}
      </div>}
    </div>
  </li>;
}

const ALL_EXT = UNIT_TYPES.filter((t) => t.ext).map((t) => t.key);
/** Ekipler sekmesi: görevdekiler, dış kurumdan istenenler ve boştakiler. `send`: özet panosundan "Ekip gönder" denen yer. */
export function TeamBoard({ incident, items, crew, send, setSend, edit }: { incident: Incident; items: Item[]; crew: Crew; send: Send | null; setSend: (s: Send | null) => void; edit: () => void }) {
  const now = useNow(), { units, closed } = incident, { teams, duty } = crew, [pick, setPick] = useState<number | null>(null), [ask, setAsk] = useState(false);
  const live = units.filter(active), own = live.filter((u) => !typeOf(u.type).ext), ext = live.filter((u) => typeOf(u.type).ext), past = units.filter((u) => !active(u));
  const free = teams.filter((t) => !duty.has(t.id)), away = teams.filter((t) => duty.has(t.id) && duty.get(t.id)!.incident !== incident.id), tasks = items.filter((i) => i.state === "ok" && incident.progress[i.id]?.state !== "done"), at = crew.spots[0]?.at;
  const late = (u: Unit) => { const m = Math.floor((now - Date.parse(u.at!)) / 60_000); return u.state === "asked" && m >= REMIND_MIN ? m : undefined; };
  const group = (title: string, l: Unit[]) => l.length > 0 && <><h3>{title} ({l.length})</h3><ul className="pcard punits">{l.map((u) => <UnitLine key={u.id} u={u} crew={crew} late={late(u)} />)}</ul></>;
  return <section className="ptasks" aria-labelledby="u-h">
    <h2 id="u-h">{closed ? "Bu olayda çalışan ekipler" : `${free.length} ekip boşta, ${own.length} ekip görevde`}</h2>
    {send && !closed && <div className="pcard psend"><h3>{send.text}: {send.name}</h3><Assign key={send.name} crew={crew} want={send} title={send.name} task={null} place={send} close={() => setSend(null)} /></div>}
    {group("Görevde", own)}{group("Dış kurumdan istenen", ext)}
    {!closed && (ask ? <div className="pcard"><Assign crew={crew} want={{ own: [], ext: ALL_EXT }} title="" task={null} close={() => setAsk(false)} /></div> : <button className="pbtn" onClick={() => setAsk(true)}>+ Dış kurumdan ekip iste</button>)}
    {!closed && byOwner(free).map(([o, l]) => <div key={o}><h3>{o}, boşta ({l.length})</h3><ul className="pcard punits">{l.map((t) => <li key={t.id} className="punitl"><div><b>{t.name} {t.example && <Example />}</b><span>{t.place}{at && `, ${crew.spots[0].name} yerine ${shortKm(kmBearing([t.lon, t.lat], at).km)}`}</span></div>
      {pick !== t.id && <button type="button" className="pbtn pbtn--s" aria-label={`${t.name} ekibini görevlendir`} onClick={() => setPick(t.id)}>Görevlendir</button>}{pick === t.id && <SendTeam team={t} crew={crew} tasks={tasks} close={() => setPick(null)} />}</li>)}</ul></div>)}
    {!closed && away.length > 0 && <details><summary>Başka olayda görevde ({away.length})</summary><ul className="pcard punits">{away.map((t) => <li key={t.id} className="punitl"><div><b>{t.name}</b><span>{duty.get(t.id)!.unit.place}</span></div></li>)}</ul></details>}
    {past.length > 0 && <details open={closed}><summary>Bitenler ve gelmeyenler ({past.length})</summary><ul className="pcard punits">{past.map((u) => <UnitLine key={u.id} u={u} crew={crew} />)}</ul></details>}
    {!closed && <button type="button" className="plink" onClick={edit}>Ekip listesini düzenle</button>}{!closed && <a className="plink" href="/saha" target="_blank" rel="noreferrer">Saha ekranını aç</a>}
  </section>;
}
