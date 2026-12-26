// Saha ekranının ortak parçaları: küçük harita, sayı ve not kutuları, bildirimin ayrıntı ekranı.
import type { Map as MlMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { clock, type Entry, type Incident, type LonLat, type MapInfo, type Report, type ReportKind, type Told } from "./data";
import { BAD_NOTE, NOTE_HINT } from "./Depts";
import { useDraft } from "./local";
import { MarkIcon } from "./marks";
import PilotMap from "./PilotMap";
import { KIND, factsOf, placeId } from "./quakeLogic";

export type Hazard = Incident["hazard"];
export const SEES: Record<Hazard, ReportKind[]> = { wildfire: ["fire", "smoke", "trapped"], earthquake: ["collapse", "trapped", "fire"], flood: ["flooded", "trapped", "landslide"] };
export const SAY: Record<ReportKind, string> = { ...KIND, trapped: "Mahsur kalan var", flooded: "Su bastı", fire: "Yangın var", smoke: "Yoğun duman var", ok: "Sorun yok" };
export const TITLE: Record<Hazard, string> = { earthquake: "Deprem", wildfire: "Orman yangını", flood: "Sel ve heyelan" };
const NONE: never[] = [], NO_KEYS = new Set<never>(), nop = () => {};

/** Küçük harita: yalnız gösterir ya da (`onPick`) yer seçtirir. `name` boşsa iğne konmaz. */
export function Mini({ info, incident: i, at, name, coast, zoom, onPick }: { info: MapInfo; incident: Incident; at: LonLat; name: string; coast: boolean; zoom: number; onPick?: (p: LonLat) => void }) {
  const [map, setMap] = useState<MlMap | null>(null), key = at.join(), first = useRef(true);
  const pin = useMemo(() => (name ? { name, at } : null), [key, name]); // eslint-disable-line react-hooks/exhaustive-deps
  const shock = useMemo(() => ({ at: null, label: "", rings: NONE, reports: onPick ? NONE : i.reports.filter((r) => r.kind !== "ok"), roads: i.roads }), [i, !onPick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!map) return; const a = map.getContainer().querySelector(".maplibregl-ctrl-attrib"); a?.classList.remove("maplibregl-compact-show"); a?.removeAttribute("open");  // kaynaklar (i) düğmesinde
    if (first.current || !onPick) map.jumpTo({ center: at, zoom }); first.current = false; }, [map, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="pf__map" data-pick={onPick ? "1" : undefined}><PilotMap theme="light" info={info} focus={null} sat={false} showLand shade low={false} ground={false} coast={coast} holes={false} facilities={NO_KEYS} fire={null} others={NONE} ahead={NONE} relief={false} exits={null} route={null} own={NONE} shock={shock} areas={NONE} pin={pin} wet={null} lasso={false} onLasso={nop} draft={NONE} onRing={nop} onPick={(p) => onPick?.(p.at)} onReady={setMap} /></div>;
}
export const NoteBox = ({ label, value, set, hint }: { label: string; value: string; set: (v: string) => void; hint: string }) => <label className="pfield">{label}<textarea rows={3} maxLength={300} value={value} placeholder={hint} onChange={(e) => set(e.target.value)} /><small className={BAD_NOTE.test(value) ? "perr" : undefined}>{NOTE_HINT}</small></label>;
/** Sayı: düğmeyle ya da yazarak. Boş, "bilinmiyor" demektir. */
export function Num({ label, hint, value, set, min = 0, max = 99, needed }: { label: string; hint?: string; value: number | null; set: (v: number | null) => void; min?: number; max?: number; needed?: boolean }) {
  return <div className="pf__ready"><div><b>{label}</b>{hint && <span>{hint}</span>}</div><span className="pask"><button type="button" aria-label={`${label}: azalt`} disabled={value == null || (needed && value <= min)} onClick={() => set(value! > min ? value! - 1 : null)}>−</button>
    <input inputMode="numeric" aria-label={label} placeholder="?" value={value ?? ""} onChange={(e) => { const t = e.target.value.replace(/\D/g, "").slice(0, String(max).length); set(t === "" ? (needed ? min : null) : Math.max(min, Math.min(max, Number(t)))); }} />
    <button type="button" aria-label={`${label}: artır`} disabled={(value ?? 0) >= max} onClick={() => set(value == null ? Math.max(1, min) : value + 1)}>+</button></span></div>;
}
/** Tek seçim; seçiliye yeniden dokununca boşalır. */
export function Seg<K extends string>({ title, all, value, set }: { title: string; all: Record<K, string>; value: K | null; set: (v: K | null) => void }) {
  return <div><h2>{title}</h2><div className="pseg3 pf__seg" role="group" aria-label={title}>{(Object.entries(all) as [K, string][]).map(([k, t]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => set(value === k ? null : k)}>{t}</button>)}</div></div>;
}
export const Unsent = ({ on }: { on: boolean }) => (on ? <p className="pf__unsent" role="status">Henüz gönderilmedi. Çıksanız da yazdıklarınız burada kalır.</p> : null);

/** Bildirimin masadaki durumu: görüldü mü, yanıt geldi mi. */
export function Seen({ t }: { t: Told }) {
  return <span className="pf__seen">{!t.told ? <b className="perr">Gönderiliyor. Bağlantı gelince masaya ulaşır</b> : t.seen ? <b className="pok">✓ Masa gördü, {clock(t.seen)}</b> : <span>Masaya ulaştı, {clock(t.told)}. Henüz bakılmadı</span>}{t.answer && <span className="pf__answer"><b>Masanın yanıtı ({clock(t.answer.at)}):</b> {t.answer.note}</span>}</span>;
}
/** Yeni işaret: aynı yerde aynı türden birden çok olabilir. Muhtarınki (m) ile birimin ikinci bildirimi (b) ayrı kimlik alır, masanın mahalle kaydını ezmez. */
export function newReport(i: Incident, kind: ReportKind, at: LonLat, place: string, who: "m" | "b"): Report {
  const used = new Set([...i.log.map((e) => e.report?.id), ...i.reports.map((r) => r.id)]), base = `f-${who}${kind}-${placeId(at).slice(2)}`;
  let id = base; for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
  return { id, at, place, kind, open: true };
}
const bare = ({ told: _t, role: _r, seen: _s, answer: _a, ...rest }: Report): Report => rest;

const COUNT_ASK: Partial<Record<ReportKind, string>> = { trapped: "Kaç kişi?", collapse: "Kaç bina?" };
const NOTE_ASK: Partial<Record<ReportKind, string>> = { trapped: "İki katlı evin çatısındalar, su yükseliyor", collapse: "Camiye bakan üç katlı bina, girişi kapandı", fire: "Bir ev yanıyor, yandaki depoda tüp var", smoke: "Duman köyün üstüne çöktü", flooded: "Su dizin üstünde, bodrumlar doldu", landslide: "Toprak yolu kapattı, üstteki ev çatladı" };
const useMore = (i: Incident, r: Report) => useDraft(`${i.id}|${r.id}`, { count: r.count ?? null, people: r.people ?? null, note: r.note ?? "", at: r.at });
const withMore = (r: Report, v: ReturnType<typeof useMore>["v"]): Report => ({ ...bare(r), at: v.at, count: v.count, people: v.people, note: v.note.trim() || null });

/** Masaya yazılmış bildirimin satırı; gönderilmemiş ek varsa oradan da gönderilir. */
export function ToldRow({ incident: i, report: r, role, send, openEdit }: { incident: Incident; report: Report; role: string; send: (b: Entry) => void; openEdit: (id: string) => void }) {
  const { v, mine, clear } = useMore(i, r);
  return <li><MarkIcon k={r.kind} /><div><b>{SAY[r.kind]}</b>{factsOf(r) && <span>{factsOf(r)}</span>}{r.note && <q>{r.note}</q>}<Seen t={r} />
    {mine && <div className="pf__unsent"><b>Gönderilmemiş ekiniz var</b>{v.note.trim() && v.note.trim() !== r.note && <q>{v.note}</q>}<button type="button" className="pbtn pbtn--s pbtn--main" disabled={BAD_NOTE.test(v.note)} onClick={() => { send({ kind: "report", report: withMore(r, v), role }); clear(); }}>Şimdi gönder</button></div>}
    {r.kind !== "ok" && <button type="button" className="pbtn pbtn--s" onClick={() => openEdit(r.id)}>{mine || r.note || r.count || r.people ? "Düzelt" : "Ayrıntı ve yer ekle"}</button>}</div></li>;
}
/** Bildirimin ayrıntıları: hepsi isteğe bağlı, bildirim zaten masaya gitmiştir. */
export function MoreForm({ info, incident: i, report: r, role, send, back, another }: { info: MapInfo; incident: Incident; report: Report; role: string; send: (b: Entry) => void; back: () => void; another: () => void }) {
  const { v, mine, set, clear } = useMore(i, r), [drop, setDrop] = useState(false), bad = BAD_NOTE.test(v.note), placed = v.at.join() !== r.at.join();
  const ask = useRef<HTMLDivElement>(null);
  useEffect(() => { if (drop) ask.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [drop]);
  const save = () => { if (mine) send({ kind: "report", report: withMore(r, v), role }); clear(); };
  return <section className="pf__form"><div className="pf__job"><p>Biliyorsanız ayrıntı ekleyin.</p><h1>{SAY[r.kind]}</h1><Seen t={r} /></div>
    {COUNT_ASK[r.kind] && <Num label={COUNT_ASK[r.kind]!} hint={v.count == null ? "Bilmiyorsanız boş bırakın" : "Yaklaşık sayı yeterli"} value={v.count} min={1} set={(count) => set({ count })} />}
    {(r.kind === "collapse" || r.kind === "fire" || r.kind === "landslide") && <Seg title="İçeride veya altında insan var mı?" all={{ yes: "Var", no: "Yok", unknown: "Bilmiyorum" }} value={v.people} set={(people) => set({ people })} />}
    <div><h2>Tam yeri</h2><p>{placed ? "Yer seçildi. Değiştirmek için başka yere dokunun." : "Haritayı yakınlaştırıp yerine dokunun."}</p><Mini info={info} incident={i} at={v.at} name={SAY[r.kind]} coast={false} zoom={14} onPick={(at) => set({ at })} /></div>
    <NoteBox label="Not" value={v.note} set={(note) => set({ note })} hint={NOTE_ASK[r.kind] ?? "Ne gördüğünüzü yazın"} />
    <Unsent on={mine} />
    {drop ? <div ref={ask} className="pf__asked" role="alertdialog" aria-label="Bildirimi geri al"><p><b>Bu bildirim masanın listesinden kalksın mı?</b></p><div className="pf__two"><button type="button" className="pbtn" onClick={() => setDrop(false)}>Vazgeç</button><button type="button" className="pbtn pf__danger" onClick={() => { clear(); send({ kind: "report", report: { ...bare(r), open: false }, role }); back(); }}>Evet, geri al</button></div></div>
      : <div className="pf__acts"><button type="button" disabled={bad} onClick={() => { save(); another(); }}><i aria-hidden="true">+</i><b>Başka bir yerde daha var</b><span>Yeni bir “{SAY[r.kind].toLocaleLowerCase("tr")}” bildirimi açar</span></button>
        <button type="button" data-k="drop" onClick={() => setDrop(true)}><i aria-hidden="true">✕</i><b>Yanlış bildirdim, geri al</b><span>Bildirimi masanın listesinden kaldırır</span></button></div>}
    <div className="pf__go"><button type="button" className="pbtn pbtn--main" disabled={bad} onClick={() => { save(); back(); }}>{mine ? "Ayrıntıları gönder" : "Tamam"}</button></div></section>;
}
