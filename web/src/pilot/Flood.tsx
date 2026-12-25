// Sel ve heyelan ekranı: başlatma, yağış, kontrol listesi.
import { useEffect, useState, type ReactNode } from "react";
import { api, clock, dayClock, num, people, rough, type Entry, type Incident, type LonLat, type MapInfo, type Rain } from "./data";
import { CheckRows, MarkKeys } from "./Quake";
import { centreOf, lowText, recordText, type FloodCheck, type FloodRecord } from "./floodLogic";

export function FloodForm({ info, busy, failed, onStart, onCancel }: { info: MapInfo; busy: boolean; failed: boolean; onStart: (district: string, at: LonLat) => void; onCancel: () => void }) {
  const [district, setDistrict] = useState("Fethiye");
  return <div className="pdialog" role="dialog" aria-modal="true" aria-labelledby="ff-h" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
    <form onSubmit={(e) => { e.preventDefault(); onStart(district, centreOf(info, district)); }}>
      <h2 id="ff-h">Sel ve heyelan tatbikatı</h2>
      <label className="pfield">Hangi ilçenin masasındasınız?<select autoFocus value={district} onChange={(e) => setDistrict(e.target.value)}>{info.districts.map((x) => x.name).sort((a, b) => a.localeCompare(b, "tr")).map((x) => <option key={x}>{x}</option>)}</select></label>
      <p>Açılınca su basan yerleri, heyelanı, mahsur kalanları ve kapanan yolları haritada işaretleyebilirsiniz.</p>
      <p className="pwarn">Bu bir tatbikat kaydı olur. Gerçek olay, giriş ve yetki eklenene kadar açılamaz. Gerçek selde 112'nin ve kaymakamlığın yönlendirmesine uyun.</p>
      {failed && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
      <div className="pdialog__end"><button type="button" className="pbtn" onClick={onCancel}>Vazgeç</button><button className="pbtn pbtn--main" disabled={busy}>Tatbikatı başlat</button></div>
    </form>
  </div>;
}

/** Son ve gelecek 24 saatin yağışı. Model tahminidir; bilinen iki yağışta gerçeğin yarısını gösterdi. */
function RainBox({ at }: { at: LonLat }) {
  const [rain, setRain] = useState<Rain | "error" | null>(null), key = at.join();
  useEffect(() => {
    let on = true;
    const load = () => api.rain(at).then((r) => on && setRain(r)).catch(() => on && setRain("error"));
    load(); const t = setInterval(load, 600_000);
    return () => { on = false; clearInterval(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rain) return <div className="pcard prain"><p>Yağış tahmini alınıyor…</p></div>;
  if (rain === "error") return <div className="pcard prain"><p>Yağış tahmini alınamadı. Meteoroloji'nin uyarısına bakın: mgm.gov.tr</p></div>;
  const past = rain.hours.slice(0, 24), next = rain.hours.slice(24), sum = (h: Rain["hours"]) => num(Math.round(h.reduce((a, x) => a + x.mm, 0))), top = next.reduce((a, x) => (x.mm > a.mm ? x : a)), max = Math.max(4, ...rain.hours.map((h) => h.mm));
  return <details className="pcard prain"><summary>Yağış: son 24 saat <b>{sum(past)} mm</b>, gelecek 24 saat <b>{sum(next)} mm</b> <span className="src src--forecast">tahmin</span></summary>
    <svg viewBox="0 0 48 16" preserveAspectRatio="none" role="img" aria-label={`Saatlik yağış: son 24 saatte ${sum(past)}, gelecek 24 saatte ${sum(next)} milimetre`}>
      {rain.hours.map((h, k) => <rect key={k} x={k + 0.12} width={0.76} y={16 - (h.mm / max) * 15} height={(h.mm / max) * 15} className={k < 24 ? "prain__past" : "prain__next"} />)}<line x1={24} x2={24} y1={0} y2={16} /></svg>
    <p>{top.mm >= 0.5 ? `En yoğun saat ${dayClock(top.valid_at)}, ${num(top.mm)} mm.` : "Gelecek 24 saatte belirgin yağış beklenmiyor."} {rain.provider}, {clock(rain.fetched_at)}.</p>
    <p className="pnote">Ölçüm değildir. Bilinen dört kuvvetli yağışın ikisinde model gerçeğin yarısını gösterdi: düşük değer güvence sayılmaz. Resmî uyarı: mgm.gov.tr</p></details>;
}
const Record = ({ r }: { r: FloodRecord }) => <span>{recordText(r)}{r.source.startsWith("http") && <> <a href={r.source} target="_blank" rel="noreferrer">haber</a></>}</span>;

export function FloodStatus({ incident: i, checks, all, busy, record, tools }: { incident: Incident; checks: FloodCheck[]; all: FloodCheck[]; busy: boolean; record: (b: Entry) => Promise<boolean>; tools: ReactNode }) {
  const told = checks.filter((c) => c.state !== "none").length, known = checks.filter((c) => c.records.length).length, first = checks.find((c) => c.state === "none");
  const count = (k: string) => i.reports.filter((r) => r.kind === k).length, wet = all.filter((c) => c.reports.some((r) => r.kind === "flooded")), living = wet.reduce((a, c) => a + (c.n.pop ?? 0), 0);
  const parts = [wet.length ? `${wet.length} mahallede su baskını` : "", count("trapped") ? `${count("trapped")} yerde mahsur kalan` : "", count("landslide") ? `${count("landslide")} heyelan` : "", i.roads.length ? `${i.roads.length} kapalı yol` : ""].filter(Boolean);
  return <section className="psum pquake" aria-labelledby="f-h">
    <div><p>Sel ve heyelan masası, {i.district}. Başlangıç: {dayClock(i.started_at)}</p><h1 id="f-h">{parts.length ? parts.join(", ") : "Henüz bildirim yok"}</h1></div>
    {wet.length > 0 && <p className="pwet"><strong>{wet.map((c) => c.n.name).join(", ")}</strong>{living >= 100 && <span>Bu mahallelerde yaklaşık {rough(living)} kişi yaşıyor. Hepsinin su altında olduğu anlamına gelmez.</span>}</p>}
    {tools}
    {!i.closed && <RainBox at={[i.lon, i.lat]} />}
    <h2>Önce nereyi arayalım?</h2>
    <p>{checks.length} yerleşimden {told} tanesinden bilgi var. {known ? `${known} yerleşimin geçmiş sel ya da heyelan kaydı var.` : "Bu ilçe için derlenmiş geçmiş kayıt yok; sıra kişi sayısına göredir."}</p>
    <progress max={checks.length || 1} value={told} aria-label="Bilgi alınan yerleşimler" />
    <CheckRows checks={checks} closed={i.closed} busy={busy} record={record} buttons={[["flooded", "Su bastı"], ["unreached", "Ulaşılamadı"], ["ok", "Sorun yok"]]} marks={["trapped", "flooded", "landslide"]}
      heading={(c) => ((c as FloodCheck).records.length ? "Geçmişte kaydı olan yerler" : first?.records.length ? "Kaydı olmayan yerler, kalabalıktan aza" : "Yerleşimler, kalabalıktan aza")}
      detail={(c) => <><span>{people(c.n)}</span>{(c as FloodCheck).records.slice(0, 1).map((r) => <Record key={r.date + r.kind} r={r} />)}{lowText(c as FloodCheck) && <span>{lowText(c as FloodCheck)}</span>}</>} />
    <p className="pnote">Sıra bir sel tahmini değildir: önce bildirim gelen, sonra ulaşılamayan, sonra geçmişte kaydı olan yerler. Kaydı olmayan yeri de su basabilir; kayıtlar haberlerden derlendi ve eksiktir.</p>
    <p className="pnote">Haritadaki mor alan, dereye yakın alçak yerdir ve araziden hesaplandı. Su basmış 34 yerin 24'ünü yakaladı, 10'unu kaçırdı: mor olmayan yer güvenli demek değildir. Örneğin Çiftlik'i Aralık 2026'da su bastı, burada mor görünmez.</p>
  </section>;
}
export function FloodLegend({ low, incident: i }: { low: boolean; incident: Incident }) {
  return <div className="psteps" aria-label="Harita açıklaması">{i.reports.some((r) => r.kind === "flooded" && r.id.startsWith("p-")) && <span className="pkey"><i className="pkey__wet" />Su basan mahalle</span>}{i.reports.some((r) => r.ring) && <span className="pkey"><i className="pkey__wet pkey__wet--area" />Çizilen su alanı</span>}
    {low && <span className="pkey"><i className="pkey__low" />Dereye yakın alçak yer (tahmin)</span>}<MarkKeys incident={{ ...i, reports: i.reports.filter((r) => r.kind !== "flooded" || !(r.ring || r.id.startsWith("p-"))) }} /></div>;
}
export function FloodTechnical({ info }: { info: MapInfo }) {
  return <details className="ptech"><summary>Kaynaklar ve varsayımlar</summary><ul>
    <li>Dereye yakın alçak yer: en az 5 km² alandan su toplayan dereye göre en çok 8 metre yüksek yer, 60 metrelik arazi verisinden. 2018–2026 sellerinde adı geçen 34 yerin %71'ini yakaladı (hedef %80), ama bütün yerleşimlerin %52'sini işaretledi (sınır %40). Bu yüzden arama sırasını değiştirmez. Menfez, kanal ve değiştirilen dere yatağı bu veride yok.</li>
    <li>Heyelan tahmini yoktur: belirleyici olan kayaç türü açık veri olarak bulunamadı, resmî kayıtta yalnız birkaç köy var.</li>
    <li>Geçmiş kayıtlar: DSİ Bölge Taşkın Planı 2010 (Muğla AFAD'ın Fethiye Afet Tehlike Analizi 2013 içinden; çoğu tarım arazisi) ve haberler. Kalabalık yerler haberlere daha çok çıkar.</li>
    <li>Yağış: Open-Meteo model tahmini, ilçe merkezi için. Dağlık kesimde daha çok yağabilir.</li>
    <li>Nüfus: Meta HRSL tahmini. Konaklayanlar: Kültür ve Turizm Bakanlığı {info.visitors.year}. Yollar ve yer adları: OpenStreetMap ({info.osm_date}).</li>
    <li>Görevler: Afet ve Acil Durum Müdahale Hizmetleri Yönetmeliği (2022), Aralık 2026 selinde açıklanan işler ve genel hazırlık. Bir görevliyle doğrulanmadı.</li></ul></details>;
}
