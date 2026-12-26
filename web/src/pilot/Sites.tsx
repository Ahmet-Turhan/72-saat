// Katmanlardaki yerler: işarete dokununca açılan bilgi kartı ve katman kutusundaki sayıya basınca açılan liste. Bilinmeyen bilgi yazılmaz.
import { useMemo, useState } from "react";
import { FACILITIES, describe, nearest, num, shortKm, type Details, type Exit, type LonLat, type MapInfo } from "./data";
import { recordText, recordsAt } from "./floodLogic";
import { kmBearing } from "./geo";
import { heliNear, heliText } from "./heli";
import type { LayerKey } from "./Layers";
import { Pop, type PopAt } from "./MapTools";
import { OFFICIAL, type SafeArea } from "./readiness";

export interface Site { key: LayerKey; at: LonLat; name: string; kind: string; near: string; district: string | null; km: number | null; where: string; facts: string[]; warn: string[]; tel: string | null; link: string | null }
export interface Src { info: MapInfo; details: Details; areas: SafeArea[]; single: Exit[] }
/** Bir katmandaki kayıt: ayrıntısı ancak gösterilince hazırlanır. */
interface Ref { key: LayerKey; at: LonLat; i: number }

const isFacility = (k: LayerKey): k is (typeof FACILITIES)[number]["key"] => FACILITIES.some((f) => f.key === k);
export function siteAt({ info, areas, single }: Src, key: LayerKey): Ref[] {
  if (key === "areas") return areas.map((a, i) => ({ key, at: [a.lon, a.lat], i }));
  if (key === "single") return single.map((e, i) => ({ key, at: e.at, i }));
  return isFacility(key) ? (info.facilities[key] ?? []).map(([, x, y], i) => ({ key, at: [x, y], i })) : [];
}
export const siteCount = (s: Src, k: LayerKey) => (k === "areas" ? s.areas.length : k === "single" ? s.single.length : isFacility(k) ? s.info.facilities[k]?.length ?? 0 : 0);

const SEA = "Alçak kıyıda: tsunami uyarısında gidilmez.";
/** `from`: verilirse (yangının yeri) yakından uzağa, yoksa ada göre sıralanır; adsızlar sonda. */
export function sitesOf(src: Src, refs: Ref[], from?: LonLat): Site[] {
  const { info, details } = src;
  const out = refs.map(({ key, at, i }): Site & { bare: boolean } => {
    const n = nearest(info, at)!.n, near = n[0], base = { key, at, near, district: n[4], km: from ? kmBearing(from, at).km : null, where: describe(info, at), tel: null, link: null, bare: false };
    if (key === "areas") {
      const a = src.areas[i];
      return { ...base, name: a.name, kind: a.own != null ? "Toplanma alanı, elle eklendi" : "Resmî toplanma alanı", facts: a.hood ? [`Mahalle: ${a.hood}`] : [], warn: a.coast === "low" ? [SEA] : [] };
    }
    if (key === "single") {
      const e = src.single[i], pop = info.places.find((p) => p[2] === at[0] && p[3] === at[1])?.[5], h = heliNear(info, at);
      return { ...base, name: e.name, kind: "Tek araç yolu olan yerleşim", facts: [...(pop ? [`Yaklaşık ${num(pop)} kişi oturuyor`] : []), ...(e.road?.name ? [`Bağlı olduğu yol: ${e.road.name}`] : []), ...(h ? [`Helikopter için en yakın yer: ${heliText(h)}`] : [])], warn: ["Bu yol kapanırsa araçla ulaşılamaz."] };
    }
    const f = FACILITIES.find((x) => x.key === key)!, [name, , , approx] = info.facilities[f.key][i], d = details[f.key]?.[at.join()] ?? {};
    if (key === "past") return { ...base, name: near, kind: f.label, facts: recordsAt(at).map(recordText), warn: [], link: recordsAt(at).map((r) => r.source).find((u) => /^https?:/.test(u)) ?? null };
    const facts = [...(d.h ? [d.h] : []), ...(d.f ?? [])], warn = d.w ? [SEA] : [];
    if (key === "heli") {
      const care = info.facilities.hospital.map(([m, x, y]) => ({ m, km: kmBearing(at, [x, y]).km })).filter((v) => v.m && /hastane/i.test(v.m)).sort((a, b) => a.km - b.km)[0];
      if (care && care.km > 0.3) facts.push(`En yakın hastane: ${care.m}, ${shortKm(care.km)} (kuş uçuşu)`);
      if (approx && OFFICIAL.some((o) => kmBearing(at, [o.lon, o.lat]).km < 0.1)) warn.push("Aynı zamanda resmî toplanma alanı: kalabalıkken inilemez.");
      warn.push(approx ? "Resmî pist değil. Tel, direk ve kilitli kapı bilinmiyor; inişe pilot karar verir." : "İnişe pilot karar verir.");
    }
    if (approx && key === "fire_station") warn.push("Yeri yaklaşık: işaret yerleşimin merkezinde duruyor.");
    return { ...base, name: name ?? `Adı haritada yok, ${near} yakını`, bare: !name, kind: key === "heli" ? (approx ? "Uygun boyda futbol sahası" : "Helikopter pisti") : d.k ?? f.label, facts, warn, tel: d.t ?? null, link: d.u ?? null };
  });
  return out.sort((a, b) => (from ? a.km! - b.km! : Number(a.bare) - Number(b.bare) || a.name.localeCompare(b.name, "tr")));
}

/** 36° 37,528' K: pilotların kullandığı derece ve dakika yazımı. */
const dm = (v: number, side: string) => { const m = Math.round((v % 1) * 60000) / 1000; return `${Math.floor(v)}° ${m.toLocaleString("tr-TR", { minimumFractionDigits: 3 })}' ${side}`; };
function Coords({ at: [x, y], pilot }: { at: LonLat; pilot: boolean }) {
  const [done, setDone] = useState<"ok" | "no" | null>(null), text = `${y.toFixed(5)}, ${x.toFixed(5)}`;
  return <p className="psite__at"><span>Koordinat<br /><b>{text}</b>{pilot && <><br /><b>{dm(y, "K")}, {dm(x, "D")}</b></>}</span>
    <button type="button" className="pbtn pbtn--s" onClick={() => { navigator.clipboard?.writeText(text).then(() => setDone("ok"), () => setDone("no")) ?? setDone("no"); }}>{done === "ok" ? "Kopyalandı" : done === "no" ? "Kopyalanamadı" : "Kopyala"}</button></p>;
}
/** Tek yer varsa bilgisi, üst üste duranlarda önce adları. */
export function SiteCard({ at, sites, more, close, zoomIn }: { at: PopAt; sites: Site[]; more: number; close: () => void; zoomIn: () => void }) {
  const [one, setOne] = useState<Site | null>(sites.length === 1 && !more ? sites[0] : null);
  if (!one) return <Pop at={at} label="Buradaki yerler" close={close}><h2>Burada {sites.length + more} yer var</h2><div className="ppop__list">{sites.map((s) => <button key={s.key + s.at + s.name} type="button" onClick={() => setOne(s)}><span className="psite__row"><b>{s.name}</b><small>{s.kind}</small></span></button>)}
    {more > 0 && <button type="button" onClick={zoomIn}>{more} yer daha var, yakınlaştır</button>}</div></Pop>;
  return <Pop at={at} label={one.name} close={close}><div className="psite">
    {sites.length > 1 && <button type="button" className="plink" onClick={() => setOne(null)}>← Buradaki {sites.length + more} yer</button>}
    <h2>{one.name}</h2><p className="psite__kind">{one.kind}. {one.where}</p>
    {one.facts.length > 0 && <ul>{one.facts.map((f) => <li key={f}>{f}</li>)}</ul>}
    {one.tel && <p>Telefon: <a href={`tel:${one.tel.replace(/ /g, "")}`}>{one.tel}</a> <span className="src">doğrulanmadı</span></p>}
    {one.warn.length > 0 && <div className="psite__warn">{one.warn.map((w) => <p key={w}>{w}</p>)}</div>}
    {one.link && <p><a href={one.link} target="_blank" rel="noreferrer">Kaynağı aç</a></p>}
    <Coords at={one.at} pilot={one.key === "heli"} /></div></Pop>;
}

const STEP = 80, low = (s: string) => s.toLocaleLowerCase("tr");
/** Katmandaki yerlerin listesi: ilçe ve ada göre süzülür, satıra basınca harita oraya gider. */
export function SiteList({ title, rows, district, back, go }: { title: string; rows: Site[]; district: string | null; back: () => void; go: (s: Site) => void }) {
  const [all] = useState(rows), names = useMemo(() => [...new Set(all.map((s) => s.district).filter((d): d is string => !!d))].sort((a, b) => a.localeCompare(b, "tr")), [all]);
  const [where, setWhere] = useState(district && names.includes(district) ? district : ""), [q, setQ] = useState(""), [max, setMax] = useState(STEP);
  const seen = all.filter((s) => (!where || s.district === where) && (!q || low(`${s.name} ${s.near}`).includes(low(q.trim()))));
  return <div className="psites"><button type="button" className="plink" autoFocus onClick={back}>← Bütün katmanlar</button>
    <h3>{title}: {seen.length} yer</h3>
    <div className="psites__f"><select aria-label="İlçe" value={where} onChange={(e) => { setWhere(e.target.value); setMax(STEP); }}><option value="">Bütün Muğla</option>{names.map((d) => <option key={d}>{d}</option>)}</select>
      <input type="search" aria-label="Listede ara" placeholder="Listede ara" value={q} onChange={(e) => { setQ(e.target.value); setMax(STEP); }} /></div>
    <ul>{seen.slice(0, max).map((s, i) => <li key={s.at.join() + i}><button type="button" onClick={() => go(s)}><b>{s.name}</b><small>{[s.kind !== title && (s.key === "heli" || s.key === "hospital" || s.key === "harbour") && s.kind, s.km != null && `yangına ${shortKm(s.km)}`, !s.name.includes(s.near) && s.near, !where && s.district !== s.near && s.district].filter(Boolean).join(", ")}</small></button></li>)}</ul>
    {!seen.length && <p>Bu aramaya uyan yer yok.</p>}
    {seen.length > max && <button type="button" className="pbtn pbtn--s" onClick={() => setMax(max + 200)}>Kalan {seen.length - max} yeri göster</button>}</div>;
}
