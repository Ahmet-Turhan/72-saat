// Su, itfaiye ve çıkış yolları: açık yollardan uzaklık, süre yok. Hesap sunucuda (supply.py).
import { useState } from "react";
import { shortKm, WATER, busTrips, num, people, via, waterApi, waterName, type LonLat, type MapInfo, type Near, type OwnWater, type Supply, type Water, type WaterKind } from "./data";

/** Haritada gösterilen yol; aynı düğmeye yeniden basınca kapanır. */
export interface Route { key: string; line: LonLat[]; label: string }
interface Props { info: MapInfo; supply: Supply | null; failed: boolean; route: Route | null; setRoute: (r: Route | null) => void }
const Show = ({ r, route, setRoute }: { r: Route } & Pick<Props, "route" | "setRoute">) => <button type="button" className="plink" aria-pressed={route?.key === r.key} onClick={() => setRoute(route?.key === r.key ? null : r)}>{route?.key === r.key ? "Yolu gizle" : "Yolu göster"}</button>;
const size = (w: Water) => (w.m2 ? `, yaklaşık ${num(w.m2 >= 10_000 ? Math.round(w.m2 / 1000) * 1000 : w.m2 >= 1000 ? Math.round(w.m2 / 100) * 100 : Math.round(w.m2 / 10) * 10)} m²` : "");

export function WaterBox({ info, supply, failed, route, setRoute, add }: Props & { add: (() => void) | null }) {
  if (!supply) return <p className="psupply">{failed ? "Su ve itfaiye uzaklıkları hesaplanamadı." : "Su ve itfaiye uzaklıkları hesaplanıyor…"}</p>;
  const { approach: a, water, stations } = supply, first = water.slice(0, 3), rest = water.slice(3);
  const row = (w: Water) => { const n = waterName(info, w); return <li key={w.kind + w.at.join()}><div><b>{n}</b><span>yoldan {shortKm(w.km)}{size(w)}{w.manual ? ", elle eklendi" : ""}</span></div><Show r={{ key: `su${w.at.join()}`, line: w.line, label: n }} {...{ route, setRoute }} /></li>; };
  return <details className="psupply"><summary><b>Su ve itfaiye</b><span>{water[0] ? `En yakın su ${shortKm(water[0].km)}` : "Yakında su kaydı yok"}, {stations[0] ? `itfaiye ${shortKm(stations[0].km)}` : "itfaiye kaydı yok"}</span></summary>
    {!a ? <p className="pwarn">Yangının çevresinde açık araç yolu bulunamadı.</p> : a.km >= 0.3 && <p>Araçla en çok <strong>{shortKm(a.km)}</strong> yakınına gidilebiliyor{a.road ? ` (${a.road})` : ""}. Aşağıdaki uzaklıklar o noktaya.</p>}
    {a && <><h3>En yakın su</h3>{first.length ? <ul className="proute">{first.map(row)}</ul> : <p>Haritada 25 km içinde araç yoluna yakın su kaydı yok.</p>}
      {rest.length > 0 && <details><summary>Diğer su noktaları ({rest.length})</summary><ul className="proute">{rest.map(row)}</ul></details>}
      <h3>En yakın itfaiye</h3>{stations.length ? <ul className="proute">{stations.map((s) => <li key={s.name}><div><b>{s.name}</b><span>yoldan {shortKm(s.km)}{s.approx ? ", yeri yaklaşık" : ""}</span></div><Show r={{ key: `itf${s.name}`, line: s.line, label: s.name }} {...{ route, setRoute }} /></li>)}</ul> : <p>25 km içinde kayıtlı istasyon yok.</p>}</>}
    {add && <button className="pbtn pbtn--s" onClick={add}>+ Su noktası ekle</button>}
    <p className="pnote">Açık haritadaki kayıtlara göre (OSM {supply.osm_date.slice(0, 7)}). Suyun dolu olduğu, alınabildiği ve yolun tankere uygunluğu bilinmiyor. Havuz için sahibinden izin gerekir. Hidrantların asıl listesi Büyükşehir İtfaiyesi'nde.</p></details>;
}

export function WaysOut({ supply, near, wind, route, setRoute }: Pick<Props, "supply" | "route" | "setRoute"> & { near: Near[]; wind: boolean }) {
  if (!supply?.ways.length) return null;
  const shut = supply.ways.filter((w) => w.km == null).length;
  return <details className="psupply"><summary><b>Tahliye hazırlığı</b><span>{supply.ways.length} yerleşimin çıkış yolu{shut ? `, ${shut} tanesinin açık yolu yok` : ""}</span></summary>
    <ul className="proute">{supply.ways.map((w) => { const n = near.find((p) => p.at[0] === w.at[0] && p.at[1] === w.at[1]), trips = n && busTrips(n); return <li key={w.at.join()}><div><b>{w.name}</b>
      {w.km == null ? <span className="perr">Haritaya göre açık araç yolu yok</span> : <><span>{w.to} yönüne {shortKm(w.km)}{via(w.roads)}</span>{w.danger_km! >= 0.1 && <span>{wind ? "Rüzgâr yönündeki alandan veya yangının yakınından" : "Yangının 1 km yakınından"} geçen bölüm: {num(w.danger_km!)} km</span>}</>}
      {n && trips != null && <span>{people(n)}, otobüsle en çok {num(trips)} sefer</span>}</div>
      {w.km != null && <Show r={{ key: `cik${w.at.join()}`, line: w.line, label: `${w.name} çıkış yolu` }} {...{ route, setRoute }} />}</li>; })}</ul>
    <p className="pnote">Tahliye kararı kaymakamlığındır; bu yalnız hazırlık bilgisidir. Yol, yangının yakınından ve rüzgâr yönünden en az geçecek biçimde seçildi. Varış yeri en az 5 km uzakta ve rüzgârın tam önünde olmayan büyük bir yerleşimdir, toplanma yeri değildir. Sefer sayısı herkesin 45 kişilik otobüse bindiği varsayımıdır.</p></details>;
}

/** Haritada yeri seçilen su noktasının adı ve türü. */
export function WaterForm({ at, saved, cancel }: { at: LonLat; saved: (l: OwnWater[]) => void; cancel: () => void }) {
  const [kind, setKind] = useState<WaterKind>("hydrant"), [name, setName] = useState(""), [state, setState] = useState<"" | "busy" | "error">("");
  return <form className="pwaterf" onSubmit={async (e) => { e.preventDefault(); setState("busy"); try { saved(await waterApi.add({ kind, name: name.trim(), lon: at[0], lat: at[1] })); } catch { setState("error"); } }}>
    <label className="pfield">Türü<select value={kind} onChange={(e) => setKind(e.target.value as WaterKind)}>{(Object.keys(WATER) as WaterKind[]).map((k) => <option key={k} value={k}>{WATER[k]}</option>)}</select></label>
    <label className="pfield">Adı veya tarifi<input required autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Okulun önündeki hidrant" /></label>
    {state === "error" && <p className="perr" role="alert">Kaydedilemedi, yeniden deneyin.</p>}
    <div className="pdialog__end"><button type="button" className="pbtn" onClick={cancel}>Vazgeç</button><button className="pbtn pbtn--main" disabled={state === "busy" || !name.trim()}>Kaydet</button></div></form>;
}

export function OwnWaterList({ list, set, go }: { list: OwnWater[]; set: (l: OwnWater[]) => void; go: (w: OwnWater) => void }) {
  return <ul className="proute">{list.map((w) => <li key={w.id}><div><button type="button" className="plink" onClick={() => go(w)}>{w.name}</button><span>{WATER[w.kind]}</span></div>
    <button type="button" className="plink" onClick={() => waterApi.remove(w.id).then(set).catch(() => null)}>Kaldır</button></li>)}</ul>;
}
