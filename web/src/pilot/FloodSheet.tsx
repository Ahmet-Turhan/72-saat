// Sel ve heyelanın yazdırılan formu.
import { clock, dayClock, monthName, people, roadNames, type Incident, type MapInfo, type OwnArea, type Roads } from "./data";
import { lowText, recordText, type FloodCheck } from "./floodLogic";
import { KIND, inDistrict } from "./quakeLogic";
import { SheetTasks } from "./Sheet";

export function FloodSheet({ info, incident: i, all, roads, areas, shot, low }: { low: boolean; info: MapInfo; incident: Incident; all: FloodCheck[]; roads: Roads | null; areas: OwnArea[]; shot: string | null }) {
  const { plan } = i, checks = all.filter((c) => c.n.district === i.district), told = checks.filter((c) => c.state !== "none"), here = areas.filter((a) => inDistrict(info, i.district, [a.lon, a.lat]));
  const some = (l: string[], max = 6) => (l.length ? `${l.slice(0, max).join(", ")}${l.length > max ? ` ve ${l.length - max} yer daha` : ""}` : "yok"), count = (k: string) => i.reports.filter((r) => r.kind === k).length;
  const lines = (["trapped", "flooded", "landslide"] as const).map((k) => [k, all.filter((c) => c.reports.some((r) => r.kind === k)).map((c) => c.n.name)] as const).filter(([, l]) => l.length);
  return <article className="psheet">
    <header><div><p className="psheet__kind">Sel ve heyelan durum ve görev formu</p><h1>{i.district} ilçesi</h1></div><p className="psheet__mode"><strong>TATBİKAT</strong>gerçek olay değil</p></header>
    <dl className="psheet__facts">
      <div><dt>Kayıt no ve başlangıç</dt><dd>{i.id} · {dayClock(i.started_at)}</dd></div>
      <div><dt>Bildirimler</dt><dd>{count("trapped")} mahsur, {checks.filter((c) => c.reports.some((r) => r.kind === "flooded")).length} mahallede su, {count("landslide")} heyelan</dd><small>ekranda işaretlenenler</small></div>
      <div><dt>Bilgi alınan yerleşim</dt><dd>{told.length} / {checks.length}</dd><small>ulaşılamayan: {some(told.filter((c) => c.state === "unreached").map((c) => c.n.name), 3)}</small></div>
      <div><dt>Toplanma alanları</dt><dd>{here.length ? some(here.map((a) => a.name), 3) : "Ekranda kayıtlı alan yok"}</dd><small>belediyenin eklediği alanlar</small></div>
    </dl>
    {(lines.length > 0 || i.roads.length > 0 || !!roads?.cut.length) && <ul className="psheet__alert">
      {lines.map(([k, l]) => <li key={k}><strong>{KIND[k]}:</strong> {some(l)}.</li>)}
      {i.roads.length > 0 && <li><strong>Kapalı yollar:</strong> {some(roadNames(i.roads))}.</li>}
      {!!roads?.cut.length && <li><strong>Araç yolu kalmayan yerler (açık haritaya göre):</strong> {some(roads.cut.map((e) => e.name))}.</li>}</ul>}
    <div className="psheet__mid">
      <figure>{shot && <img src={shot} alt="Olay haritası" />}<figcaption>Numaralar arama sırasıdır. Mavi: su basan mahalle ve çizilen su alanı.{low && " Mor alan: dereye yakın alçak yer (tahmin)."}</figcaption></figure>
      <div><h2>Önce aranacak yerler</h2><table><tbody>{checks.filter((c) => c.state !== "ok").slice(0, 6).map((c, k) => <tr key={c.id}><td>{k + 1}</td><td><strong>{c.n.name}</strong>{c.state !== "none" && <small> {KIND[c.state].toLocaleLowerCase("tr")}</small>}<br />{c.records[0] ? recordText(c.records[0]) : people(c.n)}{lowText(c) && <><br />{lowText(c)}</>}</td></tr>)}</tbody></table></div>
    </div>
    <SheetTasks incident={i} />
    <p className="psheet__foot">Prototip, operasyonel kullanım için değildir. Plan onayı: {plan ? `${dayClock(plan.at)}, ${plan.role}, kimlik doğrulanmadı` : "yok"}. Çıktı saati {clock(new Date().toISOString())}. Tahliye kararı kaymakamlığındır. Dereye yakın alçak yer araziden hesaptır, su basan yerlerin bir bölümünü kaçırır; geçmiş kayıtlar eksiktir. Heyelan tahmini içermez. Kişi sayıları tahmindir: yerleşik nüfus ve {monthName(i.started_at)} ayında tesislerde konaklayanlar. Kaynaklar: DSİ 2010 (Muğla AFAD 2013 içinde); haber kayıtları; Meta HRSL; Kültür ve Turizm Bakanlığı {info.visitors.year}; © OpenStreetMap (ODbL); ESA WorldCover 2021; Mapzen/AWS.</p>
  </article>;
}
