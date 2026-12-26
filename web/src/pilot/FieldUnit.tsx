// Belediye biriminin ekranı: işleri, biriminin durumu (ekip, kişi, araç, eksik) ve her işin yanıtı.
import { useEffect, useMemo, useRef, useState } from "react";
import { clock, dayClock, deptApi, roadNames, type Entry, type Incident, type LonLat, type MapInfo, type Report, type ReportKind } from "./data";
import { BAD_NOTE, Has } from "./Depts";
import { Mini, MoreForm, NoteBox, Num, SAY, SEES, Seg, TITLE, ToldRow, Unsent, newReport, type Hazard } from "./FieldParts";
import { hoodText } from "./Inbox";
import { onCoast } from "./coast";
import { kmBearing } from "./geo";
import { useDraft } from "./local";
import { MarkIcon } from "./marks";
import { factsOf, placeId } from "./quakeLogic";
import { LACK, LEAVE, NEED, RESULT, STOCK, active, answerText, isExt, nextOf, readyText, stateText, typeOf, type Dept, type DeptState, type HelpNeed, type Lack, type Leave, type Result, type Unit } from "./units";

/** Göreve giderken bilinmesi gerekenler: görev listesindeki uyarılarla aynı. */
const CARE: Record<Hazard, string> = { earthquake: "Hasarlı binaya girmeyin, artçı deprem olabilir.", flood: "Su altındaki yola ve dere geçişine girmeyin.", wildfire: "Yangın amirinin talimatına uyun, duman yönünde durmayın." };
const STEP: Record<string, string> = { ready: "Yola çıktık", enroute: "Vardık", onscene: "İşimiz bitti" };

/** Birimin masaya bildirdiği durum. Boş bırakılan "bilinmiyor" kalır; masa boşa sayı uydurmaz. */
function StateForm({ dept, state: d, setDepts }: { dept: Dept; state: DeptState | undefined; setDepts: (l: DeptState[]) => void }) {
  const { v, mine, set, clear } = useDraft(`birim|${dept}`, { ready: d?.ready ?? null, staff: d?.staff ?? null, leave: d?.leave ?? null, base: d?.base ?? "", stock: d?.stock ?? {}, lacks: d?.lacks ?? ([] as Lack[]), note: d?.note ?? "" });
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), bad = BAD_NOTE.test(v.note) || BAD_NOTE.test(v.base), told = !!d?.at;
  const save = async () => { setBusy(true); setFailed(false); try { setDepts(await deptApi.set({ name: dept, ...v, base: v.base.trim() || null, note: v.note.trim() || null })); clear(); setOpen(false); } catch { setFailed(true); } setBusy(false); };
  if (told && !open && !mine) return <section className="pf__form"><h2>Biriminizin durumu</h2><div className="pf__asked pf__asked--calm pf__has"><p><b>{readyText(d) || "Ekip sayısı yazılmadı"}</b></p><Has d={d} /><small>Masa bunu görüyor. {dayClock(d!.at!)} yazıldı</small><button type="button" className="pbtn" onClick={() => setOpen(true)}>Güncelle</button></div></section>;
  return <section className="pf__form"><div><h2>Biriminizin durumu</h2><p>Masa işleri buna göre dağıtır. Bilmediğinizi boş bırakın.</p></div>
    <Num label="Hazır ekip" value={v.ready} set={(ready) => set({ ready })} />
    <Num label="Görev başındaki kişi" value={v.staff} max={999} set={(staff) => set({ staff })} />
    <Seg title="Ekipler ne zaman çıkabilir?" all={LEAVE} value={v.leave} set={(leave: Leave | null) => set({ leave })} />
    <div className="pf__stock"><h2>Elinizde kullanılabilir ne var?</h2>{STOCK[dept].map(([k, label]) => <Num key={k} label={label} value={v.stock[k] ?? null} max={9999} set={(n) => { const { [k]: _, ...rest } = v.stock; set({ stock: n == null ? rest : { ...rest, [k]: n } }); }} />)}</div>
    <div><h2>Eksiğiniz var mı?</h2><div className="pf__needs">{(Object.keys(LACK) as Lack[]).map((k) => <button key={k} type="button" aria-pressed={v.lacks.includes(k)} onClick={() => set({ lacks: v.lacks.includes(k) ? v.lacks.filter((x) => x !== k) : [...v.lacks, k] })}>{LACK[k]}</button>)}</div></div>
    <label className="pfield">Ekipler nerede bekliyor?<input maxLength={300} value={v.base} placeholder="Belediye şantiyesi" onChange={(e) => set({ base: e.target.value })} /></label>
    <NoteBox label="Masaya not" value={v.note} set={(note) => set({ note })} hint="Bir kepçe tamirde, akşam vardiyası 20.00'de geliyor" />
    <Unsent on={mine} />{failed && <p className="perr" role="alert">Gönderilemedi, yeniden deneyin. Yazdıklarınız duruyor.</p>}
    <div className={told ? "pf__two" : undefined}>{told && <button type="button" className="pbtn" onClick={() => { clear(); setOpen(false); }}>Vazgeç</button>}<button type="button" className="pbtn pbtn--main pf__send" disabled={busy || bad || !mine} onClick={() => void save()}>{busy ? "Gönderiliyor…" : "Durumu gönder"}</button></div></section>;
}

/** Birimin işleri: yanıt bekleyenler önce. */
export function DeptHome({ dept, state, setDepts, incidents, openJob }: { dept: Dept; state: DeptState | undefined; setDepts: (l: DeptState[]) => void; incidents: Incident[]; openJob: (id: string) => void }) {
  const list = incidents.flatMap((i) => i.units.filter((u) => u.owner === dept && !isExt(u)).map((u) => ({ u, i })));
  const live = list.filter(({ u }) => active(u)).sort((a, b) => Number(b.u.state === "asked") - Number(a.u.state === "asked")), past = list.filter(({ u }) => !active(u));
  const fresh = live.filter(({ u }) => u.state === "asked").length;
  useEffect(() => { if (fresh) navigator.vibrate?.(200); }, [fresh]);   // yeni iş: telefon destekliyorsa kısa titreşim
  const row = ({ u, i }: { u: Unit; i: Incident }) => <li key={u.id}><button type="button" onClick={() => openJob(u.id)}><b>{u.place}</b><span>{typeOf(u.type).label}. {TITLE[i.hazard]}{u.at && `, ${clock(u.at)}`}</span><em data-state={u.state}>{u.state === "asked" ? "Yanıtlayın" : stateText(u)}</em></button></li>;
  return <div className="pf__who"><h1>{live.length ? (fresh ? `${fresh} iş yanıtınızı bekliyor` : `${live.length} işiniz sürüyor`) : "Şu an işiniz yok"}</h1>
    {live.length ? <ul>{live.map(row)}</ul> : <p>Bu sayfayı açık tutun. Masa iş iletince burada görünür.</p>}
    <StateForm dept={dept} state={state} setDepts={setDepts} />
    {past.length > 0 && <details><summary>Biten ve yapılamayan işler ({past.length})</summary><ul>{past.map(({ u }) => <li key={u.id} className="pf__past"><b>{u.place}</b><span>{stateText(u)}{u.reply ? `: ${u.reply}` : ""}{answerText(u) && ` (${answerText(u)})`}{u.at && `, ${clock(u.at)}`}</span></li>)}</ul></details>}
  </div>;
}

/** Yer adının konumu: bildirimin yeri, yoksa aynı adlı yerleşimin olaya en yakını. */
function siteOf(info: MapInfo, i: Incident, name: string): { at: LonLat; hood: boolean } | null {
  const r = i.reports.find((x) => x.place === name), c: LonLat = [i.lon, i.lat];
  const p = info.places.filter((x) => x[0] === name && (!i.district || x[4] === i.district)).sort((a, b) => kmBearing(c, [a[2], a[3]]).km - kmBearing(c, [b[2], b[3]]).km)[0];
  return p ? { at: [p[2], p[3]], hood: true } : r ? { at: r.at, hood: false } : null;
}
/** Birimin ilk bildirimi: yerleşimin durumu boşsa ya da "ulaşılamadı" ise onun yerine geçer; başka türden bildirim ayrı işaret olur. */
function reportOf(i: Incident, name: string, site: { at: LonLat; hood: boolean }, kind: ReportKind): Report {
  const own = placeId(site.at), had = i.reports.find((r) => r.id === own), slot = site.hood && (kind === "ok" || !had || had.kind === "unreached" || had.kind === "ok");
  return slot ? { id: own, at: site.at, place: name, kind, open: true } : newReport(i, kind, site.at, name, "b");
}
/** İşe yazılan yanıtlar, zaman sırasıyla: yenisi eskisini silmez. */
const saidIn = (i: Incident, id: string) => { const l: { at: string; text: string }[] = []; for (const e of i.log) if (e.kind === "unit" && e.unit!.id === id && e.unit!.reply && e.unit!.reply !== l.at(-1)?.text) l.push({ at: e.at, text: e.unit!.reply }); return l; };

const CANT = ["Boşta ekibimiz yok", "Araç yok ya da arızalı", "Yol kapalı, ulaşamıyoruz", "Bu iş birimimizin değil"];
export function Job({ info, unit: u, incident: i, sending, send, back, edit, openEdit }: { info: MapInfo; unit: Unit; incident: Incident; sending: boolean; send: (b: Entry) => void; back: () => void; edit: string | null; openEdit: (id: string, replace?: boolean) => void }) {
  const role = u.owner, next = nextOf(u), site = useMemo(() => siteOf(info, i, u.place), [info, i, u.place]);
  const { v, mine, set, clear } = useDraft(`${i.id}|is|${u.id}`, { count: u.count, people: u.people ?? null, leave: u.leave ?? null, gear: [] as string[], note: "", result: null as Result | null });
  const [mode, setMode] = useState<"no" | "note" | "end" | null>(null), form = useRef<HTMLElement>(null), said = saidIn(i, u.id), bad = BAD_NOTE.test(v.note), text = v.note.trim();
  const mineReports = i.reports.filter((r) => r.role === role && r.place === u.place), here = (k: ReportKind) => i.reports.find((r) => r.kind === k && r.place === u.place);
  const why = i.reports.filter((r) => r.place === u.place && r.kind !== "ok" && r.role !== role), hood = i.hoods.find((h) => h.place === u.place), task = u.task ? i.plan?.items?.find((t) => t.id === u.task)?.title : null, shore = !!site && i.shore?.state === "warning" && onCoast(site.at);
  const asked = i.help.find((h) => h.id === u.id), closed = i.roads.filter((r) => r.closed), { at: _, ...rest } = u;
  const step = (p: Partial<Unit>) => { send({ kind: "unit", unit: { ...rest, ...p }, role }); clear(); setMode(null); };
  useEffect(() => { if (mode) form.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [mode]);   // açılan soru ekranın dışında kalmasın
  const found = edit && mineReports.find((r) => r.id === edit);
  if (edit) return found ? <MoreForm key={found.id} info={info} incident={i} report={found} role={role} send={send} back={back} another={() => { const r = newReport(i, found.kind, site?.at ?? found.at, u.place, "b"); send({ kind: "report", report: r, role }); openEdit(r.id, true); }} />
    : <section className="pf__idle"><p>Bu bildirim artık listede değil.</p><button type="button" className="pbtn" onClick={back}>İşe dön</button></section>;
  const writeBox = (label: string, hint: string) => <><NoteBox label={label} value={v.note} set={(note) => set({ note })} hint={hint} /><Unsent on={mine && !!text} /></>;
  return <><section className="pf__job"><p>{typeOf(u.type).label}{u.at && `, ${clock(u.at)}`}</p><h1>{u.place}</h1>
      <p className="pf__why">{why.length > 0 ? why.map((r) => (r.kind === "unreached" ? "Telefonla ulaşılamıyor, gidip bakın" : [SAY[r.kind], factsOf(r)].filter(Boolean).join(", "))).join(". ") : task ?? (u.note ? typeOf(u.type).label : "Masadan bilgi alın")}</p>
      {why.length > 0 && task && <p>{task}</p>}
      {u.note && <q><b>Masanın notu:</b> {u.note}</q>}
      {why.filter((r) => r.note).map((r) => <q key={r.id}><b>{r.role === "Muhtar" ? "Muhtar" : "Bildiren"}:</b> {r.note}</q>)}
      {hood && (hoodText(hood) || hood.note) && <q><b>Mahallenin durumu:</b> {[hoodText(hood), hood.note].filter(Boolean).join(". ")}</q>}
      <p className="pf__state" data-state={u.state}>{{ asked: "Masa yanıtınızı bekliyor", ready: "İşi aldınız", enroute: "Yoldasınız", onscene: "Görev yerindesiniz", done: "İş bitti", cancelled: "Bu iş sizden kalktı" }[u.state]}{u.state !== "asked" && `, ${[u.count > 1 && `${u.count} ekip`, answerText(u)].filter(Boolean).join(", ")}`.replace(/, $/, "")}</p></section>
    {shore && <p className="pf__stop" role="alert"><b>Tsunami uyarısı sürüyor.</b> Alçak kıyıya girmeyin, yüksekte bekleyin. Oradaysanız hemen yükseğe çıkın.</p>}
    <p className="pwarn">{CARE[i.hazard]}{closed.length > 0 && <span><b>Kapalı yol:</b> {roadNames(closed).join(", ")}</span>}</p>
    {site && <Mini info={info} incident={i} at={site.at} name="Görev yeri" coast={shore} zoom={12.5} />}
    {said.length > 0 && <section className="pf__said"><h2>Masaya yazdıklarınız</h2>{said.map((x) => <q key={x.at + x.text}><small>{clock(x.at)}</small> {x.text}</q>)}</section>}
    {!active(u) ? <button type="button" className="pbtn" onClick={back}>İş listesine dön</button> : u.state !== "asked" && mode !== "end" && <>
      {site && <section><h2>Orada ne görüyorsunuz?</h2>
        {mineReports.length > 0 && <ul className="pf__told">{mineReports.map((r) => <ToldRow key={r.id} incident={i} report={r} role={role} send={send} openEdit={openEdit} />)}</ul>}
        <div className="pf__says">{([...SEES[i.hazard], "ok"] as ReportKind[]).filter((k) => !mineReports.some((r) => r.kind === k)).map((k) => <button key={k} type="button" data-k={k} onClick={() => send({ kind: "report", report: reportOf(i, u.place, site, k), role })}><MarkIcon k={k} /><b>{SAY[k]}</b>{here(k)?.told && <small>masada var</small>}</button>)}</div></section>}
      <section><h2>Destek gerekiyor mu?</h2>
        {asked ? <div className="pf__asked"><p><b>Masadan istendi: {NEED[asked.need]}</b>{asked.at && `, ${clock(asked.at)}`}</p><button type="button" className="pbtn" disabled={sending} onClick={() => send({ kind: "help", help: { id: u.id, need: asked.need, open: false }, role })}>Gerek kalmadı</button></div>
          : <div className="pf__help">{(Object.keys(NEED) as HelpNeed[]).map((k) => <button key={k} type="button" className="pbtn" disabled={sending} onClick={() => send({ kind: "help", help: { id: u.id, need: k, open: true }, role })}>{NEED[k]}</button>)}</div>}</section>
      {mode === "note" || text ? <section className="pf__form" ref={form}>{writeBox("Masaya not", "Köprüden ağır araç geçemiyor")}<div className="pf__two"><button type="button" className="pbtn" onClick={() => { clear(); setMode(null); }}>Vazgeç</button><button type="button" className="pbtn pbtn--main" disabled={sending || !text || bad} onClick={() => step({ reply: text })}>Gönder</button></div></section> : <button type="button" className="pbtn" onClick={() => setMode("note")}>Masaya not yaz</button>}</>}
    {mode === "end" && active(u) && <section className="pf__form" ref={form}><Seg title="İş nasıl bitti?" all={RESULT} value={v.result} set={(result) => set({ result })} />{writeBox("Ne yapıldı, ne kaldı?", "Yol tek şeritten açıldı, kalan moloz yarın alınacak")}</section>}
    {u.state === "asked" && (mode === "no" ? <section className="pf__form" ref={form}><h2>Neden yapamıyorsunuz?</h2><div className="pf__help">{CANT.map((c) => <button key={c} type="button" className="pbtn" disabled={sending} onClick={() => step({ state: "cancelled", reply: c })}>{c}</button>)}</div>
        {writeBox("Başka bir neden", "Ekip Göcek'te, iki saat sonra çıkabilir")}<div className="pf__two"><button type="button" className="pbtn" onClick={() => setMode(null)}>Vazgeç</button><button type="button" className="pbtn pbtn--main" disabled={sending || !text || bad} onClick={() => step({ state: "cancelled", reply: text })}>Gönder</button></div></section>
      : <section className="pf__form"><div><h2>Kim, neyle çıkıyor?</h2><p>Hangi ekibin gideceğini siz seçersiniz. Bilmediğinizi boş bırakın.</p></div>
        <Num label="Ekip" value={v.count} min={1} max={20} needed set={(n) => set({ count: n ?? 1 })} /><Num label="Kişi" value={v.people} min={1} max={999} set={(people) => set({ people })} />
        <Seg title="Ne zaman çıkıyorsunuz?" all={LEAVE} value={v.leave} set={(leave) => set({ leave })} />
        <div><h2>Yanınızda ne var?</h2><div className="pf__needs">{STOCK[role as Dept].map(([k, t]) => <button key={k} type="button" aria-pressed={v.gear.includes(t)} onClick={() => set({ gear: v.gear.includes(t) ? v.gear.filter((x) => x !== t) : [...v.gear, t] })}>{t}</button>)}</div></div>
        {writeBox("Masaya not", "Önce Çalış'taki işi bitirip geçeceğiz")}</section>)}
    {next && mode !== "no" && <div className="pf__go">
      {u.state === "asked" && <button type="button" className="pbtn" disabled={sending} onClick={() => setMode("no")}>Yapamıyoruz</button>}{mode === "end" && <button type="button" className="pbtn" onClick={() => setMode(null)}>Vazgeç</button>}
      <button type="button" className="pbtn pbtn--main" disabled={sending || bad || (mode === "end" && !v.result)} onClick={() => (u.state === "asked" ? step({ state: "ready", count: v.count, people: v.people, leave: v.leave, gear: v.gear.join(", ") || null, ...(text && { reply: text }) }) : u.state !== "onscene" ? send({ kind: "unit", unit: { ...rest, state: next[1] }, role }) : mode === "end" ? step({ state: "done", result: v.result, ...(text && { reply: text }) }) : setMode("end"))}>{sending ? "Gönderiliyor…" : u.state === "asked" ? "Alıyoruz" : mode === "end" ? "İşi bitir" : STEP[u.state] ?? next[0]}</button></div>}</>;
}
