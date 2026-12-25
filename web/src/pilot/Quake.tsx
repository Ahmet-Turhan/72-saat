// Deprem ekranı: başlatma formu, kontrol listesi, saha bildirimleri, toplanma alanları.
import { useEffect, useState, type ReactNode } from "react";
import { shortKm, api, areaApi, dayClock, num, people, type Entry, type Near, type Incident, type LonLat, type MapInfo, type OwnArea, type Quake, type QuakeEvent, type QuakeIn, type Report, type ReportKind, type Roads } from "./data";
import { BANDS, KIND, depthText, inDistrict, isLong, magText, quakeWhere, sourceText, type Check, shakeRange, shakeText, topShake } from "./quakeLogic";
import { MARK_KEYS, MarkIcon, type MarkKey } from "./marks";
import { Shore } from "./Shore";
import { coastal, onCoast } from "./coast";
import { LIST_DATE, OFFICIAL, areaName, isListed, nearestArea, regionOf, type SafeArea } from "./readiness";

export interface QuakeDraft { mode: "list" | "manual" | "sim"; event: string; spot?: { name: string; at: LonLat }; lat: string; lon: string; mag: string; depth: string; district: string; tsunami?: boolean }   // spot: listeden seçilen depremin yeri; tsunami: uyarı gelince açılan kayıt
export const NEW_QUAKE: QuakeDraft = { mode: "list", event: "", lat: "", lon: "", mag: "", depth: "", district: "Fethiye" };
export const draftOf = ({ quake: q, district }: Incident): QuakeDraft => ({ ...NEW_QUAKE, district: district ?? "", ...(q && { mode: "manual", lat: String(q.lat), lon: String(q.lon), mag: String(q.mag), depth: q.depth_km == null ? "" : String(q.depth_km) }) });
/** Tekrarı canlandırılan deprem (sunucudaki "senaryo-1957" kaydı). */
const SIM = { event: "senaryo-1957", spot: { name: "M 7,3 (1957)", at: [28.699, 36.405] as LonLat } };
const n = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(",", ".")));
const within = (v: number, a: number, b: number) => v >= a && v <= b;
export const pointOf = (d: QuakeDraft): LonLat | null => (within(n(d.lon), 25, 32) && within(n(d.lat), 34.5, 39.3) ? [n(d.lon), n(d.lat)] : null);
/** Form doldurulurken merkezin haritadaki işareti. */
export function spotOf(d: QuakeDraft): { name: string; at: LonLat } | null {
  if (d.mode === "sim") return SIM.spot;
  if (d.mode === "list") return d.spot ?? null;
  const at = pointOf(d);
  return at && { name: d.mag ? `M ${d.mag}` : "Depremin merkezi", at };
}
export function quakeIn(d: QuakeDraft): QuakeIn | null {
  if (d.mode === "sim") return { event: SIM.event };
  if (d.mode === "list") return d.event ? { event: d.event } : null;
  const p = pointOf(d), depth = n(d.depth);
  return p && within(n(d.mag), 3, 9) && (d.depth.trim() === "" || within(depth, 0, 300)) ? { lon: p[0], lat: p[1], mag: n(d.mag), depth_km: d.depth.trim() === "" ? null : depth } : null;
}

/** Bildirme formlarının ortak alt satırı. */
export const FormEnd = ({ busy, off = false, onCancel, text = "Tatbikatı başlat" }: { busy: boolean; off?: boolean; onCancel: () => void; text?: string }) => <div className="papprove">
  {text === "Tatbikatı başlat" && <p className="pnote">Tatbikat kaydı açılır. Gerçek olayda 112'yi arayın.</p>}
  <div className="papprove__row"><button type="button" className="pbtn" onClick={onCancel}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy || off}>{text}</button></div></div>;

/** new: olay açılır; add: büyüklüğü bilinmeden açılan olaya bilgisi eklenir; fix: yazılan bilgi düzeltilir. */
export function QuakeForm({ info, draft: d, set, stage, busy, failed, onPick, onStart, onCancel }: { info: MapInfo; draft: QuakeDraft; set: (d: QuakeDraft) => void; stage: "new" | "add" | "fix"; busy: boolean; failed: boolean; onPick: () => void; onStart: (q: QuakeIn | null, at: string | null) => void; onCancel: () => void }) {
  const [live, setLive] = useState<{ events: QuakeEvent[]; failed: string[]; days: number } | "error" | null>(null), [more, setMore] = useState(false);
  useEffect(() => { let on = true; if (stage !== "fix") api.quakes().then((r) => on && setLive(r)).catch(() => on && setLive("error")); return () => { on = false; }; }, [stage]);
  const up = (p: Partial<QuakeDraft>) => set({ ...d, ...p }), q = quakeIn(d), list = live && live !== "error" ? live : null, events = list?.events ?? [];
  const card = (m: QuakeDraft["mode"], title: string, note: string) => <label className="pmode3"><input type="radio" name="deprem" checked={d.mode === m} onChange={() => up({ mode: m })} /><b>{title}</b><small>{note}</small></label>;
  const field = (k: "lat" | "lon" | "mag" | "depth", label: string, hint: string, required = true) => <label className="pfield">{label}<input inputMode="decimal" required={required} value={d[k]} placeholder={hint} onChange={(e) => up({ [k]: e.target.value })} /></label>;
  return <form className="pform" aria-labelledby="qf-h" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }} onSubmit={(e) => { e.preventDefault(); if (q) onStart(q, d.mode === "list" ? events.find((x) => x.id === d.event)?.at ?? null : null); }}>
    <h1 id="qf-h">{{ new: d.tsunami ? "Tsunami uyarısı" : "Deprem bildir", add: "Depremin bilgilerini ekle", fix: "Depremin bilgilerini düzelt" }[stage]}</h1>
    {stage === "new" && <label className="pfield">Hangi ilçenin masasındasınız?<select autoFocus value={d.district} onChange={(e) => up({ district: e.target.value })}>{info.districts.map((x) => x.name).filter((x) => !d.tsunami || coastal(info, x)).sort((a, b) => a.localeCompare(b, "tr")).map((x) => <option key={x}>{x}</option>)}</select></label>}
    {stage === "new" && d.tsunami && <button type="button" className="pbtn pbtn--main" disabled={busy} onClick={() => onStart(null, null)}>Depremi beklemeden hemen başla</button>}
    {stage !== "fix" && <fieldset className="pmodes"><legend>{d.tsunami ? "Uyarıya yol açan deprem belliyse seçin" : "Hangi deprem?"}</legend>
      {card("list", "Son depremler", "AFAD ve USGS listesinden seçin")}{card("manual", "Kendim gireceğim", "Yerini ve büyüklüğünü yazın")}{card("sim", "Simülasyon", "Olmuş bir deprem bugün olsaydı")}</fieldset>}
    {d.mode === "list" && <div className="pquakes" role="radiogroup" aria-label="Son depremler">
      {!live ? <p>Liste alınıyor…</p> : live === "error" ? <p className="pwarn">Liste alınamadı. İnternet yoksa bilgiyi kendiniz girin ya da büyüklüğü sonra ekleyin.</p> : !events.length && <p>Son {live.days} günde Muğla çevresinde 3 ve üstü deprem yok.</p>}
      {events.slice(0, more ? undefined : 6).map((e) => <label key={e.id} className="pquakerow"><input type="radio" name="olay" checked={d.event === e.id} onChange={() => up({ event: e.id, spot: { name: magText({ ...e, source: e.provider }), at: [e.lon, e.lat] } })} /><b>{magText({ ...e, source: e.provider })}</b><span>{e.provider === "AFAD" ? e.place : quakeWhere(info, { ...e, source: e.provider })}<small>{dayClock(e.at)}, {e.provider}</small></span></label>)}
      {events.length > 6 && !more && <button type="button" className="plink" onClick={() => setMore(true)}>Hepsini göster ({events.length})</button>}
      {!!list?.failed.length && <p className="pnote">{list.failed.join(", ")} yanıt vermedi, liste eksik olabilir.</p>}</div>}
    {d.mode === "sim" && <div className="pcard"><p><strong>25 Nisan 1957 Fethiye depremi, M 7,3.</strong> Merkezi Dalaman'ın güneyinde, denizdeydi. Bugün olsaydı önce nereye bakılacağını, toplanma alanlarını ve zayıf yerleri görürsünüz.</p></div>}
    {d.mode === "manual" && <><div className="pquakef">{field("mag", "Büyüklük", "6,2")}{field("depth", "Derinlik, km", "bilinmiyorsa boş", false)}{field("lat", "Enlem", "36,62")}{field("lon", "Boylam", "29,11")}</div>
      <button type="button" className="pbtn pbtn--s" onClick={onPick}>Merkezi haritada göster</button>
      {pointOf(d) ? <p>Merkez: {quakeWhere(info, { lon: n(d.lon), lat: n(d.lat), mag: 0, depth_km: null, source: "manual" })}</p> : (d.lat || d.lon) && <p className="perr">Enlem 34,5 ile 39,3, boylam 25 ile 32 arasında olmalı.</p>}</>}
    {stage === "new" && !d.tsunami && <button type="button" className="plink" disabled={busy} onClick={() => onStart(null, null)}>Büyüklüğü sonra gireceğim, hemen başla</button>}
    {failed && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
    <FormEnd busy={busy} off={!q} onCancel={onCancel} text={stage === "new" ? undefined : "Kaydet"} />
  </form>;
}

type Rec = (b: Entry) => Promise<boolean>;
const where = (c: Check) => `merkeze ${num(Math.round(c.n.km))} km`;
type Button = [ReportKind, string];
type MarkKind = Exclude<ReportKind, "ok" | "unreached">;
/** Kontrol listesi: deprem ve sel masasında ortak. Numaralar haritadakiyle aynıdır. */
export function CheckRows({ checks, closed, busy, record, buttons, marks, heading, detail }: { checks: Check[]; closed: boolean; busy: boolean; record: Rec; buttons: Button[]; marks: ReportKind[]; heading: (c: Check) => string; detail: (c: Check) => ReactNode }) {
  const [all, setAll] = useState(false), shown = checks.slice(0, all ? undefined : 8);
  const mark = (c: Check, kind: ReportKind) => { const had = c.reports.find((r) => r.id === c.id); void record({ kind: "report", report: { id: c.id, at: c.n.at, place: c.n.name, kind, open: had?.kind !== kind } }); };
  const label = (k: ReportKind) => buttons.find(([x]) => x === k)?.[1] ?? KIND[k];
  return <><ol className="pchecks">{shown.map((c, k) => {
    const none = shown.filter((x) => x.state === "none"), at = none.indexOf(c), head = at === 0 || (at > 0 && heading(none[at - 1]) !== heading(c)) ? heading(c) : null;
    const own = c.reports.find((r) => r.id === c.id)?.kind, others = c.reports.filter((r) => r.id !== c.id), counts = marks.map((x) => [x, others.filter((r) => r.kind === x).length] as const).filter(([, m]) => m);
    return <li key={c.id} data-state={c.state}>{head && <h3>{head}</h3>}
      <div className="pchecks__row"><b className="pchecks__n">{c.state === "ok" ? "✓" : k + 1}</b><div><strong>{c.n.name}</strong>{detail(c)}
        {counts.length > 0 && <span className="perr">Haritada işaretli: {counts.map(([x, m]) => `${m} ${KIND[x].toLocaleLowerCase("tr")}`).join(", ")}</span>}
        {closed ? own && <span>{label(own)}</span> : <span className="pseg3" role="group" aria-label={`${c.n.name} durumu`}>{buttons.map(([x, t]) => <button key={x} type="button" data-k={x} aria-pressed={own === x} disabled={busy} onClick={() => mark(c, x)}>{t}</button>)}</span>}</div></div></li>; })}</ol>
    {checks.length > 8 && <button className="pbtn pbtn--s" onClick={() => setAll(!all)}>{all ? "İlk 8 yeri göster" : `Bütün yerleşimleri göster (${checks.length})`}</button>}</>;
}
/** Yerleşimin en yakın toplanma alanı ve yolu. Listesi olmayan ilçede alan yazılmaz: "uzak" sanılmasın. Tsunami uyarısında kıyı yerlerine yalnız yüksekteki alanlar yazılır. */
export function placeFacts(n: Near, areas: SafeArea[], roads: Roads | null, tsunami = false): string[] {
  const shore = tsunami && onCoast(n.at), x = nearestArea(shore ? areas.filter((a) => a.coast === "high") : tsunami ? areas.filter((a) => a.coast !== "low") : areas, n.at);
  return [shore && "Bir bölümü alçak kıyıda: önce yükseğe çıkılır", x && (isListed(n.district) || x.km < 1) && `${shore ? "Yüksekteki toplanma alanı" : "Toplanma alanı"}: ${areaName(x.a)}, ${shortKm(x.km)}`,
    roads?.one.some((e) => e.at.join() === n.at.join()) && "Tek araç yolu var"].filter((t): t is string => !!t);
}
/** İlçe seçilince, büyüklük bilinmese de söylenebilenler. */
function Region({ info, district, own, roads }: { info: MapInfo; district: string; own: OwnArea[]; roads: Roads | null }) {
  const r = regionOf(info, district, own), names = r.hospitals.filter((h) => !h.name.startsWith("Adı ")).map((h) => h.name);
  return <details className="pcard pregion" open><summary>{district} hakkında bilinenler</summary><dl>
    <div><dt>Oturan</dt><dd>yaklaşık {r.people} kişi</dd></div>
    <div><dt>Toplanma</dt><dd>{r.areas ? `${r.areas} alan, haritada yeşil noktalar` : "bu ilçenin listesi eklenmedi"}</dd></div>
    <div><dt>Sağlık</dt><dd>{r.hospitals.length ? `${r.hospitals.length} yer${names.length ? `. Örnek: ${names.slice(0, 2).join(", ")}` : ""}` : "haritada kayıt yok"}</dd></div>
    <div><dt>İtfaiye</dt><dd>{r.stations.length} istasyon</dd></div>
    <div><dt>Yollar</dt><dd>{roads ? `${roads.one.length} yerin tek çıkışı var` : "hesaplanıyor"}</dd></div></dl></details>;
}
/** İlk bakış: deprem nerede, bu ilçede önce nereye bakılacak. */
export function QuakeStatus({ info, incident: i, checks, others, own, areas, roads, busy, record, onEdit, go }: { info: MapInfo; incident: Incident; checks: Check[]; others: Check[]; own: OwnArea[]; areas: SafeArea[]; roads: Roads | null; busy: boolean; record: Rec; onEdit: () => void; go: (p: LonLat, zoom?: number) => void }) {
  const warned = i.shore?.state === "warning", shore = <Shore info={info} incident={i} busy={busy} record={record} go={go} />;
  const q = i.quake, answered = checks.filter((c) => c.state !== "none").length;
  const near = checks.length ? Math.min(...checks.map((c) => c.band)) : 0, closer = q && near > 0 ? [...new Set(others.filter((c) => c.band === 0).map((c) => c.n.district).filter(Boolean))] : [];
  return <section className="psum pquake" aria-labelledby="q-h">
    {q ? <><div><p>Deprem nerede oldu?</p><h1 id="q-h">{magText(q)}, {quakeWhere(info, q)}</h1></div>
      <p>{dayClock(i.started_at)}, {depthText(q)}. <span className="src">{sourceText(q)}</span> {!i.closed && <button className="plink" onClick={onEdit}>Düzelt</button>}</p></>
      : <><div><p>{i.district} ilçesinde deprem, {dayClock(i.started_at)}</p><h1 id="q-h">Büyüklüğü ve yeri henüz bilinmiyor</h1></div>
        <p>Beklemeden başlayın: muhtarları arayın, gelen bildirimi işaretleyin. Büyüklük eklenince sarsıntı tahmini ve merkeze göre sıra da gelir.</p>
        {!i.closed && <button className="pbtn pbtn--s" onClick={onEdit}>Depremin bilgilerini ekle</button>}</>}
    {warned && shore}
    {q && isLong(q) && <p className="pwarn">Bu büyüklükte merkeze uzak bir yer de ağır etkilenmiş olabilir: gelen bildirimlere öncelik verin.</p>}
    {closer.length > 0 && <p className="pwarn">{i.district} merkeze uzak kuşakta. Daha yakındaki ilçeler: {closer.slice(0, 4).join(", ")}.</p>}
    {q && checks.length > 0 && <div className="pcard pest"><h2>Tahmini sarsıntı</h2>
      <p>{i.district} ilçesinin merkeze en yakın yerleşiminde <strong>{topShake(q, checks)}</strong>.</p></div>}
    {i.district && <Region info={info} district={i.district} own={own} roads={roads} />}
    <h2>{i.district}: önce nereye bakalım?</h2>
    <p>{checks.length} yerleşimden {answered} tanesinden bilgi var.</p>
    <progress max={checks.length || 1} value={answered} aria-label="Bilgi alınan yerleşimler" />
    <CheckRows checks={checks} closed={i.closed} busy={busy} record={record} buttons={[["collapse", "Yıkım var"], ["unreached", "Ulaşılamadı"], ["ok", "Yıkım yok"]]} marks={["collapse", "fire"]}
      heading={(c) => (c.coast != null ? "Alçak kıyıdaki yerler, kalabalık olan önce" : q ? BANDS[c.band] : "Bilgi bekleyen yerler, kalabalık olan önce")} detail={(c) => <><span>{people(c.n)}{q && `, ${where(c)}`}</span>{placeFacts(c.n, areas, roads, warned).map((t) => <span key={t}>{t}</span>)}{q && shakeText(shakeRange(q, c.n.km)) !== topShake(q, checks) && <span>Tahmini sarsıntı: {shakeText(shakeRange(q, c.n.km))}</span>}</>} />
    {!warned && shore}
  </section>;
}

/** Haritada işaretlenebilen bildirimler, olay türüne göre. "hood" ve "wet": su basan mahalle ve çizilen su alanı. */
type MapTool = MarkKind | "road" | "hood" | "wet";
const MARKS: Record<Incident["hazard"], [MapTool, MarkKey, string][]> = { wildfire: [], earthquake: [["collapse", "collapse", "Yıkık bina"], ["fire", "fire", "Yangın"]],
  flood: [["hood", "flooded", "Mahalle seç"], ["wet", "flooded", "Su alanı çiz"], ["trapped", "trapped", "Mahsur kalan"], ["landslide", "landslide", "Heyelan"]] };
export function ReportMarks({ incident: i, tool, busy, start, record, reopen, onFire, go }: { incident: Incident; tool: string | null; busy: boolean; start: (t: MapTool) => void; record: Rec; reopen: (id: string) => void; onFire: (r: Report) => void; go: (p: LonLat) => void }) {
  const marks = i.reports.filter((r) => !r.id.startsWith("p-")).sort((a, b) => MARK_KEYS.indexOf(a.kind) - MARK_KEYS.indexOf(b.kind)), n = marks.length + i.roads.length;
  if (i.closed && !n) return null;
  return <section className="pmarks" aria-labelledby="qm-h"><h2 id="qm-h">{i.closed ? "Haritadaki işaretler" : "Haritada işaretle"}</h2>
    {!i.closed && <div className="ptools">{[...MARKS[i.hazard], ["road", "road", "Yol kapat"] as const].map(([t, k, label]) => <button key={t} className="pbtn" aria-pressed={tool === t} onClick={() => start(t)}><MarkIcon k={k} />{label}</button>)}</div>}
    {n > 0 && <details key={n > 4 ? "çok" : "az"} open={n <= 4}><summary>İşaretler ({n})</summary><ul>{marks.map((r) => <li key={r.id}><span><MarkIcon k={r.kind} /> {r.ring ? "Su alanı" : KIND[r.kind]}: <button className="plink" onClick={() => go(r.at)}>{r.place}</button></span>
      {!i.closed && <span className="pmarks__act">{r.kind === "fire" && <button className="plink" onClick={() => onFire(r)}>Orman yangını olarak aç</button>}<button className="plink" disabled={busy} onClick={() => record({ kind: "report", report: { id: r.id, at: r.at, place: r.place, kind: r.kind, open: false } })}>Kaldır</button></span>}</li>)}
      {i.roads.map((r) => <li key={r.id}><span><MarkIcon k="road" /> Kapalı: <button className="plink" onClick={() => go(r.at)}>{r.name ?? "adsız yol"}</button></span>{!i.closed && <button className="plink" disabled={busy} onClick={() => reopen(r.id)}>Yeniden aç</button>}</li>)}</ul></details>}
  </section>;
}
/** Açıklamada yalnız haritada bulunan işaretler durur. */
export function MarkKeys({ incident: i }: { incident: Incident }) {
  const on = MARK_KEYS.filter((k) => (k === "road" ? i.roads.length > 0 : i.reports.some((r) => r.kind === k)));
  return <>{on.map((k) => <span key={k} className="pkey"><MarkIcon k={k} />{k === "road" ? "Kapalı yol" : KIND[k]}</span>)}</>;
}

export function QuakeRoads({ roads, failed, district }: { roads: Roads | null; failed: boolean; district: string | null }) {
  if (!roads) return <section className="pexits"><h2>Yollar</h2><p>{failed ? "Yol durumu hesaplanamadı." : "Yollar denetleniyor…"}</p></section>;
  return <section className="pexits" aria-labelledby="qr-h"><h2 id="qr-h">Yollar</h2>
    {roads.cut.length > 0 && <div className="pexit pexit--cut" role="status"><strong>Araç yolu kalmayan yerler</strong><ul>{roads.cut.map((e) => <li key={e.at.join()}><b>{e.name}</b>. {e.track ? "Haritada toprak yol var, geçilip geçilmediği bilinmiyor." : "Haritada başka yol yok."}</li>)}</ul></div>}
    {roads.one.length > 0 && <p>{district} ilçesinde tek çıkışı olan yerler: {roads.one.map((e) => e.name).join(", ")}. Yolları kapanırsa araç giremez.</p>}
    {!roads.cut.length && !roads.one.length && <p>{district} ilçesindeki yerleşimlerin en az iki çıkış yolu var.</p>}</section>;
}

export function Areas({ info, list, set, district, add, go }: { info: MapInfo; list: OwnArea[]; set: (l: OwnArea[]) => void; district: string | null; add: (() => void) | null; go: (p: LonLat) => void }) {
  const here = district ? list.filter((a) => inDistrict(info, district, [a.lon, a.lat])) : list, official = !district || isListed(district) ? OFFICIAL : [], hoods = [...new Set(official.map((a) => a.hood!))];
  return <details className="psupply"><summary><b>Toplanma alanları</b><span>{[official.length && `${official.length} resmî alan${district ? "" : " (Fethiye)"}`, here.length && `${here.length} elle eklenen`].filter(Boolean).join(", ") || "Kayıtlı alan yok"}</span></summary>
    {official.length ? <><p>Fethiye Kaymakamlığı listesi, {LIST_DATE}.</p>
      <div className="phoods">{hoods.map((h) => { const l = official.filter((a) => a.hood === h); return <details key={h}><summary>{h} ({l.length})</summary><ul>{l.map((a) => <li key={`${a.lon},${a.lat}`}><button type="button" className="plink" onClick={() => go([a.lon, a.lat])}>{a.name}</button></li>)}</ul></details>; })}</div></>
      : <p>Alanları belediyenin listesinden ekleyin.</p>}
    {here.length > 0 && <ul className="proute">{here.map((a) => <li key={a.id}><div><button type="button" className="plink" onClick={() => go([a.lon, a.lat])}>{a.name}</button><span>elle eklendi</span></div>
      <button type="button" className="plink" onClick={() => areaApi.remove(a.id).then(set).catch(() => null)}>Kaldır</button></li>)}</ul>}
    {add && <button className="pbtn pbtn--s" onClick={add}>+ Toplanma alanı ekle</button>}</details>;
}
export function AreaForm({ at, saved, cancel }: { at: LonLat; saved: (l: OwnArea[]) => void; cancel: () => void }) {
  const [name, setName] = useState(""), [state, setState] = useState<"" | "busy" | "error">("");
  return <form className="pwaterf" onSubmit={async (e) => { e.preventDefault(); setState("busy"); try { saved(await areaApi.add({ name: name.trim(), lon: at[0], lat: at[1] })); } catch { setState("error"); } }}>
    <label className="pfield">Toplanma alanının adı<input required autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Beşkaza Meydanı" /></label>
    {state === "error" && <p className="perr" role="alert">Kaydedilemedi, yeniden deneyin.</p>}
    <div className="pdialog__end"><button type="button" className="pbtn" onClick={cancel}>Vazgeç</button><button className="pbtn pbtn--main" disabled={state === "busy" || !name.trim()}>Kaydet</button></div></form>;
}

export const GroundKeys = ({ areas, ground, holes, coast, listed = true }: { areas: boolean; ground: boolean; holes?: boolean; coast?: boolean; listed?: boolean }) => <>
  {coast && <><span className="pkey"><i className="pkey__coast" />Alçak kıyı (tahmin)</span>{areas && listed && <span className="pkey"><i className="pkey__area pkey__area--low">×</i>Tsunamide gidilmez</span>}<span className="pkey"><i className="pkey__area pkey__area--up">Y</i>Yüksek yer</span></>}
  {areas && <span className="pkey"><i className="pkey__area">T</i>Toplanma alanı</span>}{ground && <span className="pkey"><i className="pkey__ground" />Yumuşak ova zemini (tahmin)</span>}
  {holes && <span className="pkey pkey--holes">Sondajda sıvılaşma: <i className="pkey__hole" data-k="0" />yok <i className="pkey__hole" data-k="1" />düşük <i className="pkey__hole" data-k="2" />orta, yüksek</span>}</>;
export function QuakeLegend({ incident: i, areas, ground, coast }: { incident: Incident; areas: boolean; ground: boolean; coast: boolean }) {
  return <div className="psteps" aria-label="Harita açıklaması">{i.quake && <><span className="pkey"><i className="pkey__epi" />Depremin merkezi ({magText(i.quake)})</span><span className="pkey pkey--wide">Kesik halkalar: kuşak sınırı</span></>}<GroundKeys areas={areas} ground={ground} coast={coast} listed={isListed(i.district)} /><MarkKeys incident={i} /></div>;
}
