// Deprem yokken bakılan ekran: Fethiye'de ne eksik, kim ne yapacak, hangi yol kapanırsa kim kopar. Puan vermez; kaynaklar Sources.tsx'tedir.
import { useState, type ReactNode } from "react";
import { gapApi, rough, type Exit, type GapState, type LonLat, type MapInfo, type OwnArea } from "./data";
import { BAD_NOTE, NOTE_HINT } from "./Depts";
import { Areas } from "./Quake";
import { ShoreReady } from "./Shore";
import { shoreOf, shoreSum } from "./coast";
import { ASK_TEXT, STATE_TEXT, UNKNOWN, type Gap, type Neck } from "./gaps";
import { heliNear, heliText } from "./heli";
import { OFFICIAL, READY, sites, type Site } from "./readiness";

const est = <span className="src src--forecast">tahmin</span>;
type Go = (p: LonLat, zoom?: number) => void;
export interface Trial { at: LonLat[]; cut: Exit[]; one: Exit[]; state: "ok" | "busy" | "error" }

/** Durum seçimi ve kısa not. */
function Status({ id, text, had, set }: { id: string; text: Record<GapState["state"], string>; had: GapState | undefined; set: (l: GapState[]) => void }) {
  const [note, setNote] = useState(had?.note ?? ""), [failed, setFailed] = useState(false), now = had?.state ?? "open", bad = BAD_NOTE.test(note);
  const save = async (state: GapState["state"]) => { setFailed(false); try { set(await gapApi.set({ key: id, state, note: note.trim() || null })); } catch { setFailed(true); } };
  return <div className="pgap__st"><span className="pseg3" role="group" aria-label="Durum">{(["open", "plan", "done"] as const).map((k) => <button key={k} type="button" data-k={k === "done" ? "ok" : undefined} aria-pressed={now === k} onClick={() => void save(k)}>{text[k]}</button>)}</span>
    <label className="pfield">Not<input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => { if (!bad && note.trim() !== (had?.note ?? "")) void save(now); }} placeholder="Mart ayında yer bakılacak" /></label>
    {bad && <p className="perr" role="alert">{NOTE_HINT}</p>}{failed && <p className="perr" role="alert">Kaydedilemedi, yeniden deneyin.</p>}</div>;
}
const Chip = ({ s, text }: { s: GapState["state"]; text: Record<GapState["state"], string> }) => <em className="pgap__chip" data-s={s}>{text[s]}</em>;

export function ReadyScreen({ info, gaps, necks, states, setStates, trial, startTrial, tryAt, clearTrial, trying, areas, setAreas, go, add, onQuake, onBack, onPrint, showCoast, showGround }: { info: MapInfo; gaps: Gap[]; necks: Neck[] | null; states: GapState[]; setStates: (l: GapState[]) => void; trial: Trial | null; startTrial: () => void; tryAt: (p: LonLat) => void; clearTrial: () => void; trying: boolean; areas: OwnArea[]; setAreas: (l: OwnArea[]) => void; go: Go; add: () => void; onQuake: () => void; onBack: () => void; onPrint: () => void; showCoast: (v: boolean) => void; showGround: (v: boolean) => void }) {
  const [all, setAll] = useState(false), d = READY.district, hospitals = sites(info, "hospital", d), stations = sites(info, "fire_station", d), of = (k: string) => states.find((s) => s.key === k), st = (k: string) => of(k)?.state ?? "open";
  const shore = shoreSum(shoreOf(info, d, 1)), holes = [0, 1, 2].map((k) => READY.boreholes.filter((b) => b[2] === k).length), rank = { open: 0, plan: 1, done: 2 }, list = [...gaps].sort((a, b) => rank[st(a.key)] - rank[st(b.key)]), count = (s: string) => gaps.filter((g) => st(g.key) === s).length;
  const pop = new Map(info.places.map((p) => [`${p[2]},${p[3]}`, p[5] ?? 0])), sum = (l: Exit[]) => rough(l.reduce((a, e) => a + (pop.get(e.at.join()) ?? 0), 0)), names = (l: Exit[]) => l.map((e) => e.name).join(", ");
  const siteList = (l: Site[]) => <ul className="proute">{l.map((s) => <li key={s.at.join()}><div><button type="button" className="plink" onClick={() => go(s.at)}>{s.name}</button></div></li>)}</ul>;
  const box = (title: string, line: ReactNode, body: ReactNode, open?: (v: boolean) => void) => <details className="psupply" onToggle={open && ((e) => open(e.currentTarget.open))}><summary><b>{title}</b><span>{line}</span></summary>{body}</details>;
  return <>
    <button className="plink pback" onClick={onBack}>← Olay listesi</button>
    <section className="psum pready" aria-labelledby="rd-h">
      <div><h1 id="rd-h">{d} depreme hazır mı?</h1><p>{gaps.length} eksik var: {count("open")} açık, {count("plan")} planlandı, {count("done")} bitti.</p></div>
      <ul className="pgaps">{list.map((g) => <li key={g.key} data-s={st(g.key)}><details><summary><span><b>{g.title}</b><small>{g.who}</small></span><Chip s={st(g.key)} text={STATE_TEXT} /></summary>
        <p>{g.why}</p><p><b>Yapılacak:</b> {g.todo}</p>
        {g.places.length > 0 && <ul className="pgap__at">{g.places.slice(0, 12).map((p, n) => <li key={n}><button type="button" className="plink" onClick={() => go(p.at, 14)}>{p.name}</button>{p.text && <span>{p.text}</span>}</li>)}{g.places.length > 12 && <li>ve {g.places.length - 12} yer daha</li>}</ul>}
        <Status id={g.key} text={STATE_TEXT} had={of(g.key)} set={setStates} /></details></li>)}</ul>
    </section>
    <section className="ptrial" aria-labelledby="tr-h"><h2 id="tr-h">Bu yol kapanırsa kim mahsur kalır?</h2>
      {!trial?.at.length ? <p>Haritada bir yola dokunun ya da aşağıdan seçin. Kayıt açılmaz, yalnız denemedir.</p>
        : <div className={trial.cut.length ? "pexit pexit--cut" : "pexit"} role="status">{trial.state === "busy" ? <p>Hesaplanıyor…</p> : trial.state === "error" ? <p>Hesaplanamadı, yeniden deneyin.</p>
          : trial.cut.length ? <><strong>{trial.cut.length} yerleşime araçla gidilemez, yaklaşık {sum(trial.cut)} kişi</strong><p>{names(trial.cut)}</p><ul className="phelis">{trial.cut.map((e) => { const h = heliNear(info, e.at); return h && <li key={e.at.join()}>{e.name}: helikopter için en yakın yer {heliText(h)}</li>; })}</ul>{trial.cut.some((e) => e.track) && <p>Haritada toprak yol da var: {names(trial.cut.filter((e) => e.track))}. Geçilip geçilmediği bilinmiyor.</p>}</>
          : <strong>Hiçbir yerleşim yolsuz kalmıyor.</strong>}
          {trial.state === "ok" && trial.one.length > 0 && <p>Tek yolu kalan: {names(trial.one)}.</p>}</div>}
      <div className="papprove__row"><button type="button" className="pbtn" aria-pressed={trying} onClick={startTrial}>{trial?.at.length ? "Bir yol daha kapat" : "Haritada yol seç"}</button>{!!trial?.at.length && <button type="button" className="pbtn" onClick={clearTrial}>Temizle</button>}</div>
      {necks && necks.length > 0 && <><h3>En çok kişiyi yolsuz bırakan yerler {est}</h3><ul className="proute">{necks.slice(0, all ? undefined : 5).map((n) => <li key={n.at.join()}><div><b>{n.places.slice(0, 4).map((p) => p.name).join(", ")}{n.places.length > 4 ? ` ve ${n.places.length - 4} yer` : ""}</b><span>{rough(n.people)} kişi{n.bridge ? ", yol köprüden geçiyor" : ""}</span></div><button type="button" className="pbtn pbtn--s" aria-label={`${n.places[0].name} yolunu kapatmayı dene`} onClick={() => tryAt(n.at)}>Dene</button></li>)}</ul>
        {necks.length > 5 && <button type="button" className="plink" onClick={() => setAll(!all)}>{all ? "İlk 5 yeri göster" : `Hepsini göster (${necks.length})`}</button>}</>}
    </section>
    <section aria-labelledby="un-h"><h2 id="un-h">Henüz bilinmeyenler</h2><p>Bunlar açık veride yok. Kimden isteneceği yanında yazıyor.</p>
      <ul className="pgaps">{UNKNOWN.map((u) => <li key={u.key} data-s={st(u.key)}><details><summary><span><b>{u.title}</b><small>{u.who}</small></span><Chip s={st(u.key)} text={ASK_TEXT} /></summary><Status id={u.key} text={ASK_TEXT} had={of(u.key)} set={setStates} /></details></li>)}</ul></section>
    <h2>Fethiye'de ne var?</h2>
    <Areas info={info} list={areas} set={setAreas} district={d} add={add} go={go} />
    {box("Kıyı ve tsunami", `Alçak kıyıda ${rough(shore.people)} kişi ve ${OFFICIAL.filter((a) => a.coast === "low").length} toplanma alanı var`, <ShoreReady info={info} district={d} go={go} />, showCoast)}
    {box("Riskli zemin", "Hangi noktada zemin ölçülmüş, sonuç ne", <><p>Fethiye'de oturanların yaklaşık %{Math.round((READY.soft_people / READY.people) * 100)} kadarı yumuşak ova zemininde {est}: neredeyse her yer aynı olduğu için bu, neresinin daha riskli olduğunu söylemez. Farkı ölçüm gösterir: haritadaki 40 sondajın {holes[0]} tanesinde sıvılaşma beklenmiyor, {holes[1]} tanesinde düşük, {holes[2]} tanesinde orta ya da yüksek. Sıvılaşan zemin kısa süre çamur gibi davranır, bina batabilir ya da yan yatabilir.</p></>, showGround)}
    {box("Hastane ve sağlık ocağı", `Haritada ${hospitals.length} yer kayıtlı`, siteList(hospitals))}
    {box("İtfaiye", `${stations.length} istasyon`, siteList(stations))}
    <div className="papprove"><div className="papprove__row"><button className="pbtn" onClick={onPrint}>Listeyi yazdır</button><button className="pbtn pbtn--main" onClick={onQuake}>Deprem tatbikatı başlat</button></div></div>
  </>;
}
