// Sel ve heyelan ekranı: başlatma, yağış, kontrol listesi.
import { useEffect, useState, type ReactNode } from "react";
import { api, dayClock, num, people, rough, type Entry, type Incident, type LonLat, type MapInfo, type Rain } from "./data";
import { CheckRows, FormEnd, MarkKeys } from "./Quake";
import { centreOf, lowText, recordText, type FloodCheck, type FloodRecord } from "./floodLogic";

export function FloodForm({ info, district, setDistrict, busy, failed, onStart, onCancel }: { info: MapInfo; district: string; setDistrict: (d: string) => void; busy: boolean; failed: boolean; onStart: (district: string, at: LonLat) => void; onCancel: () => void }) {
  return <form className="pform" aria-labelledby="ff-h" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }} onSubmit={(e) => { e.preventDefault(); onStart(district, centreOf(info, district)); }}>
      <h1 id="ff-h">Sel bildir</h1>
      <label className="pfield">Hangi ilçenin masasındasınız?<select autoFocus value={district} onChange={(e) => setDistrict(e.target.value)}>{info.districts.map((x) => x.name).sort((a, b) => a.localeCompare(b, "tr")).map((x) => <option key={x}>{x}</option>)}</select></label>
      <p>Açılınca su basan yerleri, heyelanı, mahsur kalanları ve kapanan yolları haritada işaretleyebilirsiniz.</p>
      {failed && <p className="perr" role="alert">Kayıt yapılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
      <FormEnd busy={busy} onCancel={onCancel} />
    </form>;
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
    <p>{top.mm >= 0.5 ? `En yoğun saat ${dayClock(top.valid_at)}, ${num(top.mm)} mm.` : "Gelecek 24 saatte belirgin yağış beklenmiyor."} Resmî uyarı: mgm.gov.tr</p></details>;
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
    <p>{checks.length} yerleşimden {told} tanesinden bilgi var. {known ? `${known} yerleşimin geçmiş sel ya da heyelan kaydı var.` : ""}</p>
    <progress max={checks.length || 1} value={told} aria-label="Bilgi alınan yerleşimler" />
    <CheckRows checks={checks} closed={i.closed} busy={busy} record={record} buttons={[["flooded", "Su bastı"], ["unreached", "Ulaşılamadı"], ["ok", "Sorun yok"]]} marks={["trapped", "flooded", "landslide"]}
      heading={(c) => ((c as FloodCheck).records.length ? "Geçmişte kaydı olan yerler" : first?.records.length ? "Kaydı olmayan yerler, kalabalıktan aza" : "Yerleşimler, kalabalıktan aza")}
      detail={(c) => <><span>{people(c.n)}</span>{(c as FloodCheck).records.slice(0, 1).map((r) => <Record key={r.date + r.kind} r={r} />)}{lowText(c as FloodCheck) && <span>{lowText(c as FloodCheck)}</span>}</>} />
  </section>;
}
export function FloodLegend({ low, incident: i }: { low: boolean; incident: Incident }) {
  return <div className="psteps" aria-label="Harita açıklaması">{i.reports.some((r) => r.kind === "flooded" && r.id.startsWith("p-")) && <span className="pkey"><i className="pkey__wet" />Su basan mahalle</span>}{i.reports.some((r) => r.ring) && <span className="pkey"><i className="pkey__wet pkey__wet--area" />Çizilen su alanı</span>}
    {low && <span className="pkey"><i className="pkey__low" />Dereye yakın alçak yer (tahmin)</span>}<MarkKeys incident={{ ...i, reports: i.reports.filter((r) => r.kind !== "flooded" || !(r.ring || r.id.startsWith("p-"))) }} /></div>;
}
