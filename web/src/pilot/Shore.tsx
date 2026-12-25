// Deprem masasının kıyı bölümü: uyarının durumu, alçak kıyıdaki kişiler, gidilmeyecek toplanma alanları, yüksek yerler.
import { shortKm, clock, monthName, monthOf, num, rough, span, type Entry, type Incident, type LonLat, type MapInfo } from "./data";
import { shoreOf, shorePeople, shoreSum, type ShorePlace } from "./coast";
import { OFFICIAL, isListed } from "./readiness";

const est = <span className="src src--forecast">tahmin</span>;
const LOW_AREAS = OFFICIAL.filter((a) => a.coast === "low");
type Go = (p: LonLat, zoom?: number) => void;

/** Yerleşimler ve yoldan en yakın yüksek yer; ikisi de haritada açılır. */
function ShoreRows({ list, go }: { list: ShorePlace[]; go: Go }) {
  return <ul className="proute">{list.map((p) => <li key={p.at.join()}><div><button type="button" className="plink" onClick={() => go(p.at, 14)}>{p.name}</button><span>{shorePeople(p)}</span></div>
    {p.high ? <button type="button" className="plink" onClick={() => go(p.high!.at, 15)}>yüksek yer {shortKm(p.high.km)}</button> : <span>yüksek yer: veri eksik</span>}</li>)}</ul>;
}
function LowAreas({ go }: { go: Go }) {
  const hoods = [...new Set(LOW_AREAS.map((a) => a.hood!))];
  return <details className="pshore__areas"><summary>Tsunamide gidilmeyecek {LOW_AREAS.length} toplanma alanı</summary>
    <ul>{hoods.map((h) => <li key={h}><b>{h}:</b> {LOW_AREAS.filter((a) => a.hood === h).map((a, k) => <span key={`${a.lon},${a.lat}`}>{k > 0 && ", "}<button type="button" className="plink" onClick={() => go([a.lon, a.lat])}>{a.name}</button></span>)}</li>)}</ul></details>;
}
const Note = () => <p className="pnote">Uzaklık yoldan, süre değildir. Yüksek yer: denizden 30 m yüksek ya da kıyıdan 3 km içeride. Alçak kıyı dalga tahmini değildir; dalganın ne zaman geleceği ve nereye varacağı hesaplanmaz.</p>;

export function Shore({ info, incident: i, busy, record, go }: { info: MapInfo; incident: Incident; busy: boolean; record: (b: Entry) => Promise<boolean>; go: Go }) {
  const list = shoreOf(info, i.district, info.visitors.months[monthOf(i.started_at)]), sum = shoreSum(list), on = i.shore?.state === "warning";
  if (!list.length) return null;
  const button = (state: "warning" | "none", text: string) => <button type="button" data-k={state === "none" ? "ok" : "warning"} aria-pressed={i.shore?.state === state} disabled={busy || i.closed} onClick={() => { if (i.shore?.state !== state) void record({ kind: "shore", shore: state }); }}>{text}</button>;
  return <section className="pshore" data-on={on || undefined} aria-labelledby="sh-h"><h2 id="sh-h">{on ? "Tsunami uyarısı var: kıyı" : "Kıyı ve tsunami"}</h2>
    <p id="sh-q">AFAD ya da Kandilli tsunami uyarısı yayımladı mı?</p>
    <span className="pseg3 pseg3--two" role="group" aria-labelledby="sh-q">{button("warning", "Uyarı var")}{button("none", i.shore?.state === "warning" ? "Uyarı kalktı" : "Uyarı yok")}</span>
    {i.shore && <p className="pnote">Saat {clock(i.shore.at)} işaretlendi.</p>}
    {on ? <p className="pwarn">Alçak kıyıya ekip göndermeyin, oradakiler hemen yükseğe çıksın. Araçla değil, yürüyerek; yetişemeyen sağlam ve yüksek bir binanın üst katlarına. Boşaltma kararını kaymakamlık verir. İlk dalga en büyüğü olmayabilir: uyarı resmen kalkmadan dönülmez.</p>
      : <p className="pwarn">Kıyıda kuvvetli ya da uzun sarsıntı olduysa, deniz birden çekildiyse uyarı beklenmez: herkes hemen yükseğe çıkar.</p>}
    <p>{i.district} ilçesinin alçak kıyısında yaklaşık <strong>{rough(sum.people)} kişi</strong> oturuyor {est}.{sum.guests[1] >= 20 && ` ${monthName(i.started_at)} ayında tesislerde ${span(...sum.guests)} kişi daha kalıyor olabilir.`} Günübirlik gelenler bilinmiyor.</p>
    {isListed(i.district) ? <LowAreas go={go} /> : <p>Bu ilçenin toplanma alanı listesi eklenmedi, hangilerinin alçakta kaldığı bilinmiyor.</p>}
    <h3>Kıyıdaki yerler, kalabalık olan önce</h3>
    <ShoreRows list={list.slice(0, on ? 10 : 6)} go={go} />
    {list.length > (on ? 10 : 6) && <details className="pshore__areas"><summary>Diğer kıyı yerleri ({list.length - (on ? 10 : 6)})</summary><ShoreRows list={list.slice(on ? 10 : 6)} go={go} /></details>}
    <Note /></section>;
}

/** Hazırlık ekranındaki kutunun içi. */
export function ShoreReady({ info, district, go }: { info: MapInfo; district: string; go: Go }) {
  const list = shoreOf(info, district, 1), sum = shoreSum(list);
  return <>
    <p>Fethiye'de tsunami nadirdir ama olmuştur: 1851'de su yaklaşık 1,8 metre yükseldi, 1956'da 250 metre içeri girdi. Bir çalışma, kötü durumda 3,5 metrelik dalganın 1 kilometre içeri ulaşabileceğini hesapladı.</p>
    <p>Alçak kıyıda oturan {rough(sum.people)} kişinin {rough(sum.far)} kadarı yüksek yere yoldan 1 km'den uzak {est}. En yoğun ayda tesislerde {span(...sum.guests)} kişi daha kalıyor. Yakın bir depremde dalga 20 dakika içinde gelebilir: yürüyüş yolları ve levhalar önceden belli olmalı.</p>
    <LowAreas go={go} />
    <ShoreRows list={list.slice(0, 10)} go={go} /><Note /></>;
}
export const ShoreSources = () => <>
  <li>Alçak kıyı: denizden en çok 10 m yüksek, kıyıya en çok 2 km uzak yer. Yavuz ve ark. (2022, NHESS 22) çalışmasında 3,5 m'lik dalga için hesaplanan su basma alanının %99,6'sını kapsıyor, ondan 2,2 kat geniş. O çalışma ilçe merkezinin güney kıyısını ve diğer ilçeleri içermiyor; oralarda sınanmadı.</li>
  <li>Yüksek yer: Kızılhaç ve NOAA'nın genel önerisi (30 m yükseklik ya da 3 km içeri). Yol ağı OpenStreetMap; yolun depremden sonra açık olduğu bilinmiyor. Yol bazı yerlerde kıyıdan geçebilir.</li>
  <li>Geçmiş tsunamiler: Altınok ve ark. (2011, NHESS 11). 20 dakika: Yalçıner ve ark. (2008), Rodos ile Fethiye arasındaki bir kırılma için.</li></>;
