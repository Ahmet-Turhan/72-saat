// Görev ve ekip ekranları. Durumlar sunucudaki günlüğe yazılır; ekran hiçbir kuruma kendiliğinden haber göndermez.
import { useEffect, useState } from "react";
import { clock, type Entry, type Incident, type Near, type PlanItem } from "./data";
import { PHASES, phaseOf } from "./tasks";
import { DUTIES, NEXT, REMIND_MIN, STATE, UNIT_TYPES, active, typeOf, unitName, type Owner, type Unit, type UnitState } from "./units";

export interface Item extends PlanItem { why?: string; alt?: string; units?: string[] }
type Record = (b: Entry) => Promise<boolean>;
const newId = (p: string) => `${p}-${Date.now().toString(36)}`;

/** Yarım dakikada bir yenilenen saat: "12 dakikadır yanıt yok" yazısı için. */
function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

export function TaskBoard({ incident, items, dirty, busy, edit, add, record, assign }: { incident: Incident; items: Item[]; dirty: boolean; busy: boolean; edit: (id: string, p: Partial<Item>) => void; add: (t: Item) => void; record: Record; assign: (type: string, task: string) => void }) {
  const saved = !!incident.plan && !dirty, on = items.filter((t) => t.state === "ok"), done = on.filter((t) => incident.progress[t.id]?.state === "done").length;
  const [own, setOwn] = useState<{ title: string; who: Owner } | null>(null);
  return <section className="ptasks" aria-labelledby="t-h">
    <h2 id="t-h">{saved ? `${on.length} görevden ${done} tanesi bitti` : "Yapılacak görevler"}</h2>
    {saved ? <progress max={on.length} value={done} aria-label="Biten görevler" /> : !incident.closed && <p className="pnote">İşaretli görevler plana girer. İstemediğinizin işaretini kaldırın, sonra alttan onaylayın.</p>}
    {PHASES.map((name, p) => { const list = items.filter((t) => phaseOf(t.id) === p); return list.length > 0 && <div key={name}><h3>{name}</h3>
      <ol>{list.map((t) => <TaskCard key={t.id} t={t} incident={incident} saved={saved} busy={busy} edit={edit} record={record} assign={assign} />)}</ol></div>; })}
    {!incident.closed && (own ? <form className="pcard" onSubmit={(e) => { e.preventDefault(); add({ id: newId("ek"), ...own, state: "ok", edited: true }); setOwn(null); }}>
      <label className="pfield">Görev<textarea rows={2} autoFocus required maxLength={300} value={own.title} onChange={(e) => setOwn({ ...own, title: e.target.value })} /></label>
      <Who value={own.who} set={(who) => setOwn({ ...own, who })} />
      <div className="pdialog__end"><button type="button" className="pbtn" onClick={() => setOwn(null)}>Vazgeç</button><button className="pbtn pbtn--main">Ekle</button></div>
    </form> : <button className="pbtn" onClick={() => setOwn({ title: "", who: "Nöbetçi görevli" })}>+ Kendi görevini ekle</button>)}
    <p className="pnote">Öneriler {incident.hazard !== "wildfire" ? "yönetmelik ve" : "yönetmelik, Muğla afet planı (İRAP) ve"} genel hazırlık işlerinden derlendi; bir görevliyle henüz doğrulanmadı.</p>
  </section>;
}
const Who = ({ value, set }: { value: Owner; set: (o: Owner) => void }) => <label className="pfield">Kim yapacak<select value={value} onChange={(e) => set(e.target.value as Owner)}>{DUTIES.map((d) => <option key={d}>{d}</option>)}</select></label>;

function TaskCard({ t, incident, saved, busy, edit, record, assign }: { t: Item; incident: Incident; saved: boolean; busy: boolean; edit: (id: string, p: Partial<Item>) => void; record: Record; assign: (type: string, task: string) => void }) {
  const [open, setOpen] = useState(false), [editing, setEditing] = useState(false);
  const pr = incident.progress[t.id], state = !saved || t.state === "off" ? t.state : pr?.state ?? "todo", locked = incident.closed;
  const units = incident.units.filter((u) => u.task === t.id && u.state !== "cancelled");
  const mark = (s: "todo" | "doing" | "done") => record({ kind: "task", task: { id: t.id, state: s } });
  return <li className="pcard" data-state={state}>
    {saved || locked ? <span className="ptask__mark" aria-hidden="true">{state === "done" ? "✓" : state === "doing" ? "…" : state === "off" ? "–" : ""}</span>
      : <input type="checkbox" aria-label={`Plana al: ${t.title}`} checked={t.state === "ok"} onChange={(e) => edit(t.id, { state: e.target.checked ? "ok" : "off" })} />}
    <div>
      <p className="ptask__title">{t.title}</p>
      <p className="ptask__who"><b className="pwho">{t.who}</b>{saved && t.state === "off" && "plana alınmadı"}{state === "doing" && `başladı, ${clock(pr!.at)}`}{state === "done" && <span className="pok">bitti, {clock(pr!.at)}</span>}{t.edited && "✎ düzeltildi"}</p>
      {units.length > 0 && <ul className="ptask__units">{units.map((u) => <li key={u.id}>{unitName(u)}: {STATE[u.state].toLocaleLowerCase("tr")}</li>)}</ul>}
      <div className="ptask__act">
        {saved && !locked && t.state === "ok" && (state === "todo" ? <button className="pbtn pbtn--s" disabled={busy} onClick={() => mark("doing")}>Başladı</button>
          : state === "doing" ? <button className="pbtn pbtn--s pbtn--main" disabled={busy} onClick={() => mark("done")}>Bitti</button> : <button className="plink" disabled={busy} onClick={() => mark("doing")}>Bitmedi</button>)}
        {!locked && t.state === "ok" && t.units && <button className="plink" onClick={() => assign(t.units![0], t.id)}>Araç ekle</button>}
        <button className="plink" aria-expanded={open} onClick={() => { setOpen(!open); setEditing(false); }}>{open ? "Kapat" : "Ayrıntı"}</button>
      </div>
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

export interface Draft { type: string; task: string | null }
export function UnitBoard({ incident, items, near, busy, draft, setDraft, record }: { incident: Incident; items: Item[]; near: Near[]; busy: boolean; draft: Draft | null; setDraft: (d: Draft | null) => void; record: Record }) {
  const now = useNow(), { units, closed } = incident, taskName = (id: string | null) => items.find((t) => t.id === id)?.title;
  const group = (title: string, list: Unit[]) => list.length > 0 && <div key={title}><h3>{title}</h3><ol>{list.map((u) => {
    const wait = Math.floor((now - Date.parse(u.at!)) / 60000), next = NEXT[u.state], set = (state: UnitState) => { const { at: _, ...rest } = u; void record({ kind: "unit", unit: { ...rest, state } }); };
    return <li key={u.id} className="pcard punit" data-state={u.state}><div>
      <p className="ptask__title">{unitName(u)}</p>
      <p className="ptask__who"><b className="pwho">{u.owner}</b>{u.place}</p>
      <p className="punit__state"><b>{STATE[u.state]}</b> {clock(u.at!)}{u.state === "asked" && wait >= REMIND_MIN && <strong className="perr"> {wait} dakikadır yanıt yok, yeniden arayın</strong>}</p>
      {u.task && taskName(u.task) && <p className="pnote">Görev: {taskName(u.task)}</p>}
      {!closed && active(u) && <div className="ptask__act">{next && <button className="pbtn pbtn--s pbtn--main" disabled={busy} onClick={() => set(next[1])}>{next[0]}</button>}
        {(u.state === "asked" || u.state === "ready") && <button className="plink" disabled={busy} onClick={() => set("cancelled")}>{u.state === "asked" ? "Verilemedi" : "İptal et"}</button>}</div>}
    </div></li>; })}</ol></div>;
  const live = units.filter(active);
  return <section className="ptasks" aria-labelledby="u-h">
    <h2 id="u-h">{live.length ? `${live.length} ekip veya araç kaydı açık` : "Henüz ekip veya araç yok"}</h2>
    {!closed && (draft ? <UnitForm key={`${draft.type}${draft.task}`} draft={draft} items={items} near={near} busy={busy} cancel={() => setDraft(null)} save={async (u) => { if (await record({ kind: "unit", unit: u })) setDraft(null); }} />
      : <button className="pbtn pbtn--main" onClick={() => setDraft({ type: "tanker", task: null })}>+ Ekip veya araç ekle</button>)}
    {group("Dış kurumdan istenenler", live.filter((u) => typeOf(u.type).ext))}
    {group("Belediye ekipleri", live.filter((u) => !typeOf(u.type).ext))}
    {units.length > live.length && <details><summary>Bitenler ve gelmeyenler ({units.length - live.length})</summary>{group("", units.filter((u) => !active(u)))}</details>}
    <p className="pnote">Bu ekran takip içindir, kuruma kendiliğinden haber göndermez. Kurumu arayın, yanıtı buraya işleyin.</p>
  </section>;
}

function UnitForm({ draft, items, near, busy, cancel, save }: { draft: Draft; items: Item[]; near: Near[]; busy: boolean; cancel: () => void; save: (u: Unit) => void }) {
  const [type, setType] = useState(draft.type), [count, setCount] = useState(1), [task, setTask] = useState(draft.task ?? "");
  const spots = [...new Set(near.slice(0, 8).map((n) => n.name))], [spot, setSpot] = useState(spots[0] ?? ""), [other, setOther] = useState("");
  const t = typeOf(type), opts = (ext: boolean) => UNIT_TYPES.filter((u) => !!u.ext === ext).map((u) => <option key={u.key} value={u.key}>{u.label} ({u.owner})</option>);
  const suggested = items.find((i) => i.id === task)?.units;
  return <form className="pcard punitf" onSubmit={(e) => { e.preventDefault(); save({ id: newId("e"), type, owner: t.owner, count, place: spot || other.trim(), task: task || null, state: t.ext ? "asked" : "ready" }); }}>
    {suggested && suggested.length > 1 && <div className="pchips">{suggested.map((k) => <button key={k} type="button" aria-pressed={k === type} onClick={() => setType(k)}>{typeOf(k).label}</button>)}</div>}
    <label className="pfield">Ne gerekiyor?<select value={type} onChange={(e) => setType(e.target.value)}><optgroup label="Belediye görevlendirir">{opts(false)}</optgroup><optgroup label="Dış kurumdan istenir">{opts(true)}</optgroup></select></label>
    <div className="pfield">Kaç tane?<span className="pcount"><button type="button" aria-label="Azalt" disabled={count < 2} onClick={() => setCount(count - 1)}>−</button><output>{count}</output><button type="button" aria-label="Artır" disabled={count > 98} onClick={() => setCount(count + 1)}>+</button></span></div>
    <label className="pfield">Nereye?<select value={spot} onChange={(e) => setSpot(e.target.value)}>{spots.map((s) => <option key={s}>{s}</option>)}<option value="">Başka bir yer</option></select></label>
    {!spot && <label className="pfield">Yerin adı<input required maxLength={120} value={other} onChange={(e) => setOther(e.target.value)} /></label>}
    <label className="pfield">Hangi görev için?<select value={task} onChange={(e) => setTask(e.target.value)}><option value="">Belirtme</option>{items.filter((i) => i.state === "ok").map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}</select></label>
    {t.ext && <p className="pwarn">{t.owner === "Orman idaresi" ? "Uçak, helikopter ve orman ekiplerini orman idaresi görevlendirir. " : `Bu aracı ${t.owner} görevlendirir. `}Önce arayıp isteyin, sonra buraya "istendi" diye yazın.</p>}
    <div className="pdialog__end"><button type="button" className="pbtn" onClick={cancel}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy}>{t.ext ? "İstendi olarak yaz" : "Görevlendir"}</button></div>
  </form>;
}
