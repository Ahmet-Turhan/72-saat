// Depremin yazdırılan formu: onaylı plan, kontrol sırası ve gelen bildirimler.
import { clock, dayClock, monthName, num, people, roadNames, type Incident, type MapInfo, type OwnArea, type Roads } from "./data";
import { KIND, depthText, inDistrict, isLong, magText, quakeWhere, shakeRange, shakeText, sourceText, topShake, type Check } from "./quakeLogic";
import { placeFacts } from "./Quake";
import { rough } from "./data";
import { shoreOf, shoreSum } from "./coast";
import { LIST_DATE, OFFICIAL, isListed, withOfficial } from "./readiness";
import { SheetTasks } from "./Sheet";

export function QuakeSheet({ info, incident: i, all, roads, areas, shot }: { info: MapInfo; incident: Incident; all: Check[]; roads: Roads | null; areas: OwnArea[]; shot: string | null }) {
  const q = i.quake, safe = withOfficial(areas), { plan } = i, checks = all.filter((c) => c.n.district === i.district), told = checks.filter((c) => c.state !== "none"), names = (s: Check["state"]) => told.filter((c) => c.state === s).map((c) => c.n.name);
  const count = (k: "collapse" | "fire") => i.reports.filter((r) => r.kind === k).length, here = areas.filter((a) => inDistrict(info, i.district, [a.lon, a.lat]));
  const warned = i.shore?.state === "warning", lowAreas = isListed(i.district) ? OFFICIAL.filter((a) => a.coast === "low") : [], hoods = [...new Set(lowAreas.map((a) => a.hood!))].map((h) => `${h} ${lowAreas.filter((a) => a.hood === h).length}`);
  const some = (l: string[], max = 6) => (l.length ? `${l.slice(0, max).join(", ")}${l.length > max ? ` ve ${l.length - max} yer daha` : ""}` : "yok");
  return <article className="psheet">
    <header><div><p className="psheet__kind">Deprem durum ve görev formu, {i.district} ilçesi</p><h1>{q ? `${magText(q)}, ${quakeWhere(info, q)}` : "Büyüklüğü ve yeri henüz bilinmiyor"}</h1></div>
      <p className="psheet__mode"><strong>TATBİKAT</strong>gerçek olay değil</p></header>
    <dl className="psheet__facts">
      <div><dt>Kayıt no ve deprem saati</dt><dd>{i.id} · {dayClock(i.started_at)}</dd></div>
      <div><dt>Deprem</dt>{q ? <><dd>{magText(q)}, {depthText(q)}</dd><small>{sourceText(q)}{checks.length > 0 && <><br />İlçede tahmini sarsıntı: {topShake(q, checks)}</>}</small></> : <><dd>bilinmiyor</dd><small>{warned ? "sıra: önce alçak kıyı" : "sıra kişi sayısına göre"}</small></>}</div>
      <div><dt>Bilgi alınan yerleşim</dt><dd>{told.length} / {checks.length}</dd><small>ulaşılamayan: {some(names("unreached"), 3)}</small></div>
      <div><dt>Bildirimler</dt><dd>{count("collapse")} yıkım, {count("fire")} yangın</dd><small>ekranda işaretlenenler</small></div>
    </dl>
    {(warned || all.some((c) => c.state === "collapse" || c.state === "fire") || i.roads.length > 0 || !!roads?.cut.length || (q && isLong(q))) && <ul className="psheet__alert">
      {warned && <li><strong>Tsunami uyarısı var ({clock(i.shore!.at)}).</strong> Alçak kıyıda yaklaşık {rough(shoreSum(shoreOf(info, i.district, 1)).people)} kişi oturuyor. Uyarı resmen kalkmadan kıyıya dönülmez.{hoods.length > 0 && ` Gidilmeyecek ${lowAreas.length} toplanma alanı: ${hoods.join(", ")}.`}</li>}
      {(["collapse", "fire"] as const).map((k) => { const l = all.filter((c) => c.reports.some((r) => r.kind === k)).map((c) => c.n.name); return l.length > 0 && <li key={k}><strong>{k === "collapse" ? "Yıkım bildirilen yerler" : "Yangın bildirilen yerler"}:</strong> {some(l)}.</li>; })}
      {i.roads.length > 0 && <li><strong>Kapalı yollar:</strong> {some(roadNames(i.roads))}.</li>}
      {!!roads?.cut.length && <li><strong>Araç yolu kalmayan yerler (açık haritaya göre):</strong> {some(roads.cut.map((e) => e.name))}.</li>}
      {q && isLong(q) && <li>Bu büyüklükte fay onlarca kilometre kırılır; merkeze uzak yerler de ağır etkilenmiş olabilir.</li>}</ul>}
    <div className="psheet__mid">
      <figure>{shot && <img src={shot} alt="Olay haritası" />}<figcaption>Numaralar kontrol sırasıdır, hasar tahmini değildir.</figcaption></figure>
      <div><h2>Önce bakılacak yerler</h2><table><tbody>{checks.filter((c) => c.state !== "ok").slice(0, 6).map((c, k) => <tr key={c.id}><td>{k + 1}</td><td><strong>{c.n.name}</strong>{c.state !== "none" && <small> {KIND[c.state].toLocaleLowerCase("tr")}</small>}<br />{q && `merkeze ${num(Math.round(c.n.km))} km, `}{people(c.n)}{placeFacts(c.n, safe, null, warned).filter((t) => /oplanma alanı:/.test(t)).map((t) => <span key={t}><br />{t}</span>)}{q && shakeText(shakeRange(q, c.n.km)) !== topShake(q, checks) && <><br />sarsıntı {shakeText(shakeRange(q, c.n.km))}</>}</td></tr>)}</tbody></table></div>
    </div>
    <dl className="psheet__facts psheet__reach"><div><dt>Toplanma alanları</dt><dd>{[isListed(i.district) && `${OFFICIAL.length} resmî alan`, here.length > 0 && `eklenen: ${some(here.map((a) => a.name))}`].filter(Boolean).join("; ") || "Ekranda kayıtlı alan yok"}</dd><small>{isListed(i.district) ? `Kaymakamlık listesi, ${LIST_DATE}. En yakın alanlar yukarıda.` : "Belediyenin eklediği alanlar"}</small></div>
      <div><dt>Tek çıkışı olan yerler</dt><dd>{roads ? some(roads.one.map((e) => e.name)) : "hesaplanamadı"}</dd><small>Açık haritaya göre, sahada doğrulanmadı.</small></div></dl>
    <SheetTasks incident={i} />
    <p className="psheet__foot">Prototip, operasyonel kullanım için değildir. Plan onayı: {plan ? `${dayClock(plan.at)}, ${plan.role}, kimlik doğrulanmadı` : "yok"}. Çıktı saati {clock(new Date().toISOString())}. Arama kurtarma AFAD'ın, tahliye talimatı vali ve kaymakamındır. Sarsıntı aralığı hesaptır, ölçüm değildir; hasar tahmini içermez. Kişi sayıları tahmindir: yerleşik nüfus ve {monthName(i.started_at)} ayında tesislerde konaklayanlar. Kaynaklar: AFAD; Fethiye Kaymakamlığı; USGS; ISC-GEM; Allen vd. 2012; Meta HRSL; Kültür ve Turizm Bakanlığı {info.visitors.year}; © OpenStreetMap (ODbL); ESA WorldCover 2021; Mapzen/AWS.</p>
  </article>;
}
