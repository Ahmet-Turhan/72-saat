// Sahadan gelenler: muhtarın ve ekiplerin yazdıkları, okunmamış olan önce. Masa görür, kısa yanıt yazar ya da birime iletir.
import { useState } from "react";
import { clock, type Entry, type Hood, type HoodNeed, type Incident, type LonLat, type Told } from "./data";
import { KIND, factsOf } from "./quakeLogic";
import { hoodSend, sendOf, type Send } from "./alerts";
import { BAD_NOTE, NOTE_HINT } from "./Depts";

export const HOOD_NEED: Record<HoodNeed, string> = { medical: "Hasta veya yaralı var", shelter: "Barınma", food: "Yemek ve su", machine: "İş makinesi", carry: "Yürüyemeyen kişiler var", animal: "Hayvanlar için yardım" };
const WORKS: [keyof Pick<Hood, "road" | "water" | "power" | "phone">, string][] = [["road", "yol kapalı"], ["water", "su yok"], ["power", "elektrik yok"], ["phone", "telefon çekmiyor"]];
const QUICK = ["Gördük, birimi yönlendiriyoruz.", "112'ye ve AFAD'a ilettik.", "Telefonunuz açık kalsın, arayacağız."];
interface Told2 { id: string; at: LonLat; place: string; title: string; facts: string; note?: string | null; road?: LonLat | null; told: Told; send: Send | null }
const outside = (r: Told) => !!r.role && r.role !== "Nöbetçi görevli" && r.role !== "Tatbikat";
const first = (s: string) => s.slice(0, 1).toLocaleUpperCase("tr") + s.slice(1);
export const hoodText = (h: Hood) => first([...WORKS.filter(([k]) => h[k] === "bad").map(([, t]) => t), ...h.needs.map((n) => HOOD_NEED[n].toLocaleLowerCase("tr"))].join(", "));
export const toldOf = (i: Incident): Told2[] => [
  ...i.reports.filter(outside).map((r) => ({ id: r.id, at: r.at, place: r.place, title: KIND[r.kind], facts: factsOf(r), note: r.note, told: r, send: sendOf(r) })),
  ...i.hoods.filter(outside).map((h) => ({ id: h.id, at: h.at, place: h.place, title: "Mahalle durumu", facts: (hoodText(h) || "Sorun bildirilmedi").toLocaleLowerCase("tr"), note: h.note, road: h.road_at, told: h, send: hoodSend(h) })),
].sort((a, b) => b.told.told!.localeCompare(a.told.told!));
export const unseen = (i: Incident) => toldOf(i).filter((t) => !t.told.seen).length;

export function Inbox({ incident, busy, record, onSend, go, show }: { incident: Incident; busy: boolean; record: (b: Entry) => Promise<boolean>; onSend: (s: Send) => void; go: (p: LonLat) => void; show: (p: LonLat, name: string) => void }) {
  const all = toldOf(incident), fresh = all.filter((t) => !t.told.seen), old = all.filter((t) => t.told.seen), [answer, setAnswer] = useState<string | null>(null), [text, setText] = useState("");
  if (!all.length) return null;
  const see = async (id: string, note: string | null) => { if (await record({ kind: "seen", seen: { id, note } })) { setAnswer(null); setText(""); } };
  const row = (t: Told2) => <li key={t.id}><p className="pinbox__who">{t.told.role}, {clock(t.told.told!)}</p><p><b>{t.title}</b>{t.facts && `: ${t.facts}`}</p><p><button type="button" className="plink" onClick={() => go(t.at)}>{t.place}</button>{t.road && <>{" "}<button type="button" className="plink" onClick={() => show(t.road!, "Yol burada kapalı (muhtar)")}>Kapanan yolu göster</button></>}</p>{t.note && <q>{t.note}</q>}
    {t.told.answer && <p className="pok">Yanıtınız ({clock(t.told.answer.at)}): {t.told.answer.note}</p>}
    {!incident.closed && (answer === t.id ? <form className="pinbox__ans" onSubmit={(e) => { e.preventDefault(); void see(t.id, text.trim()); }}>
        <div>{QUICK.map((x) => <button key={x} type="button" className="pbtn pbtn--s" disabled={busy} onClick={() => void see(t.id, x)}>{x}</button>)}</div>
        <label className="pfield">Kendiniz yazın<input autoFocus maxLength={300} value={text} onChange={(e) => setText(e.target.value)} /></label>{BAD_NOTE.test(text) && <p className="perr" role="alert">{NOTE_HINT}</p>}
        <div className="pdialog__end"><button type="button" className="pbtn pbtn--s" onClick={() => setAnswer(null)}>Vazgeç</button><button className="pbtn pbtn--s pbtn--main" disabled={busy || !text.trim() || BAD_NOTE.test(text)}>Gönder</button></div></form>
      : <div className="pinbox__act">{t.send && <button type="button" className="pbtn pbtn--s pbtn--main" onClick={() => { if (!t.told.seen) void see(t.id, null); onSend(t.send!); }}>Birime ilet</button>}{!t.told.seen && <button type="button" className="pbtn pbtn--s" disabled={busy} onClick={() => void see(t.id, null)}>Gördüm</button>}<button type="button" className="plink" onClick={() => { setText(""); setAnswer(t.id); }}>Yanıtla</button></div>)}</li>;
  return <section className="pinbox" aria-labelledby="in-h"><h2 id="in-h">Sahadan gelenler{fresh.length > 0 && <b>{fresh.length} yeni</b>}</h2>
    {fresh.length > 0 && <ul>{fresh.map(row)}</ul>}
    {old.length > 0 && <details><summary>Görülenler ({old.length})</summary><ul>{old.map(row)}</ul></details>}</section>;
}
