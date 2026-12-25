// Deprem yokken bakılan ekran: Fethiye'de ne var, neresi eksik. Puan vermez; her sayının yanında kaynağı durur.
import { useState, type ReactNode } from "react";
import { num, rough, type Access, type LonLat, type MapInfo, type OwnArea } from "./data";
import { Areas } from "./Quake";
import { ShoreReady, ShoreSources } from "./Shore";
import { shoreOf, shoreSum } from "./coast";
import { LIST_DATE, ODD, OFFICIAL, READY, areaName, farPlaces, singleIn, sites, type Site } from "./readiness";

const est = <span className="src src--forecast">tahmin</span>;
const pct = (a: number) => Math.round((a / READY.people) * 100);
export function ReadyScreen({ info, single, areas, setAreas, go, add, onQuake, onBack, showExits, showCoast }: { info: MapInfo; single: Access | null; areas: OwnArea[]; setAreas: (l: OwnArea[]) => void; go: (p: LonLat, zoom?: number) => void; add: () => void; onQuake: () => void; onBack: () => void; showExits: (v: boolean) => void; showCoast: (v: boolean) => void }) {
  const [all, setAll] = useState(false), d = READY.district, far = farPlaces(info), hospitals = sites(info, "hospital", d), stations = sites(info, "fire_station", d), exits = single ? singleIn(info, single, d) : null;
  const soft = OFFICIAL.filter((a) => a.soft).length, holes = [0, 1, 2].map((k) => READY.boreholes.filter((b) => b[2] === k).length);
  const siteList = (l: Site[]) => <ul className="proute">{l.map((s) => <li key={s.at.join()}><div><button type="button" className="plink" onClick={() => go(s.at)}>{s.name}</button><span>{s.soft ? "yumuşak ova zemininde" : "ova zemini dışında"}</span></div></li>)}</ul>;
  const box = (title: string, line: ReactNode, body: ReactNode, open?: (v: boolean) => void) => <details className="psupply" onToggle={open && ((e) => open(e.currentTarget.open))}><summary><b>{title}</b><span>{line}</span></summary>{body}</details>;
  return <>
    <button className="plink pback" onClick={onBack}>← Olay listesi</button>
    <section className="psum pready" aria-labelledby="rd-h">
      <div><h1 id="rd-h">{d} depreme hazır mı?</h1><p>Eldeki açık verilere göre eksik görünen yerler. Tek bir puan verilmez: bina yaşı gibi en önemli bilgi açık değil.</p></div>
      <dl className="pnums">
        <div><dt>{OFFICIAL.length}</dt><dd>resmî toplanma alanı var. <small>Fethiye Kaymakamlığı, {LIST_DATE}</small></dd></div>
        <div><dt>{rough(READY.far_people)}</dt><dd>kişi, en yakın alana 1 km'den uzakta oturuyor (%{pct(READY.far_people)}). <small>{est}, kuş uçuşu</small></dd></div>
        <div><dt>{rough(READY.soft_people)}</dt><dd>kişi yumuşak ova zemininde oturuyor (%{pct(READY.soft_people)}). <small>{est}, araziden</small></dd></div>
      </dl>
      <h2>Toplanma alanına uzak kalan yerler</h2>
      <ol className="pfront">{far.slice(0, all ? undefined : 8).map((f, k) => <li key={f.at.join()}><b>{k + 1}</b><div><button type="button" className="plink" onClick={() => go(f.at, 13)}>{f.name}</button></div><span>{rough(f.far)} kişi uzakta</span></li>)}</ol>
      {far.length > 8 && <button className="pbtn pbtn--s" onClick={() => setAll(!all)}>{all ? "İlk 8 yeri göster" : `Hepsini göster (${far.length})`}</button>}
      <p className="pnote">İlk 8 numara haritada da var. 1 km sınırını biz seçtik (yaklaşık 15 dakika yürüyüş), resmî ölçüt değildir. Listede olmayan bir alan varsa aşağıdan ekleyin.</p>
    </section>
    <Areas info={info} list={areas} set={setAreas} district={d} add={add} go={go} />
    {box("Riskli zemin", `Alanların ${soft} tanesi, sağlık yerlerinin ${hospitals.filter((h) => h.soft).length} / ${hospitals.length} tanesi ova zemininde`, <>
      <p>Haritadaki kahverengi alan, düz ova zeminidir. Kum, çakıl ve kilden oluşan zemin depremde kayadan daha çok sallanır. Yer altı suyu yüzeye yakınsa zemin sıvılaşabilir: kısa süre çamur gibi davranır, binalar batar ya da yan yatar.</p>
      <p>Haritadaki siyah çerçeveli noktalar gerçek ölçümdür: 40 sondajın {holes[0]} tanesinde sıvılaşma beklenmiyor, {holes[1]} tanesinde düşük, {holes[2]} tanesinde orta ya da yüksek (7,0 büyüklüğünde deprem varsayımı, 2016).</p>
      <p className="pwarn">İki çalışma tam uyuşmuyor. 2016'daki, riski çoğu yerde düşük buldu. 256 sondajlı 2025 çalışması kıyıya doğru çok yükseğe çıktığını bildirdi; onun haritası açık değil. Bir parsel için karar, zemin etüdüyle verilir.</p>
      <p className="pnote">Boyalı yer olmayan bir nokta güvenli demek değildir: tahmin, küçük vadi tabanlarını ve yamaç eteklerini kaçırıyor. Açık alanda toplanmaya zemin engel değildir.</p></>)}
    {box("Kıyı ve tsunami", `Alçak kıyıda ${rough(shoreSum(shoreOf(info, d, 1)).people)} kişi ve ${OFFICIAL.filter((a) => a.coast === "low").length} toplanma alanı var`, <ShoreReady info={info} district={d} go={go} />, showCoast)}
    {box("Hastane ve sağlık ocağı", `Haritada ${hospitals.length} yer kayıtlı`, <>{siteList(hospitals)}<p className="pnote">Açık haritadan, eksik olabilir. Binaların depreme dayanıklılığı bilinmiyor.</p></>)}
    {box("İtfaiye", `${stations.length} istasyon`, siteList(stations))}
    {box("Tek çıkışı olan yerler", exits ? `${exits.length} yerleşim, yolu kapanırsa araç giremez` : "Yükleniyor…", <><p>{exits?.map((e, k) => <span key={e.at.join()}>{k > 0 && ", "}<button type="button" className="plink" onClick={() => go(e.at, 13)}>{e.name}</button></span>)}</p><p className="pnote">Yollar haritada mor görünüyor. Açık haritaya göre; köprülerin dayanıklılığı bilinmiyor.</p></>, showExits)}
    {box("Belediyeden öğrenilecekler", "Açık kaynakta bulunamayan bilgiler", <ul>
      <li>Binaların yaşı, kat sayısı ve riskli yapı listesi.</li>
      <li>Toplanma alanlarının büyüklüğü, suyu, tuvaleti ve elektriği. Yer sayısı yeterli görünse de alan kalabalığa yetmeyebilir.</li>
      <li>Geçici barınma alanlarının yeri: belediye 9 alan olduğunu açıkladı, yerleri yayımlanmadı.</li>
      <li>Bakanlık onaylı mikrobölgeleme haritası. Belediye, merkez mahallelerde 1.237 hektar için sıvılaşmaya karşı özel önlem kararı aldı; haritası açık değil.</li>
      <li>Toplanma alanı listesinin güncel hâli: elimizdeki {LIST_DATE} tarihli.{ODD.length > 0 && <> Şu alanların yeri, yazılan mahallenin sınırı dışında görünüyor: {ODD.map(areaName).join(", ")}. Hata listede de olabilir, açık haritadaki sınırda da.</>}</li></ul>)}
    <details className="ptech"><summary>Kaynaklar ve varsayımlar</summary><ul>
      <li>Toplanma alanları: Fethiye Kaymakamlığı, Fethiye İlçesi Afet ve Acil Durum Toplanma Alanları, {LIST_DATE}.</li>
      <li>Uzakta oturanlar: Meta HRSL nüfus tahmini (30 m) ile en yakın alana kuş uçuşu uzaklık. Yürüme yolu daha uzundur. Yazın konaklayanlar dahil değil; ilçe toplamı {num(READY.people)} kişi.</li>
      <li>Ova zemini: 300 m'lik alanda ortalama eğim %5'in altında olan yerler (sınır: Wald ve Allen, 2007). Fethiye'nin yayımlanmış jeoloji haritasıyla sınandı: genç çökellerin %74'ünü buldu (hedef %80 idi, tutmadı), kayayı yanlış işaretlemedi (hedef en çok %20).</li>
      <li>Sondajlar: Işık, Ünsal, Gürbüz ve Şişman (2016), Gazi Üniv. Müh. Mim. Fak. Dergisi 31(4). Yerleri makaledeki şekilden okundu, 100 metre kadar kayabilir. İki yöntemden yüksek çıkanı alındı.</li>
      <ShoreSources />
      <li>2025 çalışması: Türe ve Çelikkollu, EGU25-103.</li></ul></details>
    <div className="papprove"><button className="pbtn pbtn--main" onClick={onQuake}>Deprem tatbikatı başlat</button></div>
  </>;
}
