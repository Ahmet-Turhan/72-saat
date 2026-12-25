// Deprem yokken bakılan ekran: Fethiye'de ne var, neresi zayıf. Puan vermez; kaynaklar Sources.tsx'tedir.
import { useState, type ReactNode } from "react";
import { rough, type Access, type LonLat, type MapInfo, type OwnArea } from "./data";
import { Areas } from "./Quake";
import { ShoreReady } from "./Shore";
import { shoreOf, shoreSum } from "./coast";
import { OFFICIAL, READY, farPlaces, singleIn, sites, type Site } from "./readiness";

const est = <span className="src src--forecast">tahmin</span>;
const pct = (a: number) => Math.round((a / READY.people) * 100);
export function ReadyScreen({ info, single, areas, setAreas, go, add, onQuake, onBack, showExits, showCoast, showGround }: { info: MapInfo; single: Access | null; areas: OwnArea[]; setAreas: (l: OwnArea[]) => void; go: (p: LonLat, zoom?: number) => void; add: () => void; onQuake: () => void; onBack: () => void; showExits: (v: boolean) => void; showCoast: (v: boolean) => void; showGround: (v: boolean) => void }) {
  const [all, setAll] = useState(false), d = READY.district, far = farPlaces(info), hospitals = sites(info, "hospital", d), stations = sites(info, "fire_station", d), exits = single ? singleIn(info, single, d) : null;
  const shore = shoreSum(shoreOf(info, d, 1)), holes = [0, 1, 2].map((k) => READY.boreholes.filter((b) => b[2] === k).length);
  const siteList = (l: Site[]) => <ul className="proute">{l.map((s) => <li key={s.at.join()}><div><button type="button" className="plink" onClick={() => go(s.at)}>{s.name}</button></div></li>)}</ul>;
  const box = (title: string, line: ReactNode, body: ReactNode, open?: (v: boolean) => void) => <details className="psupply" onToggle={open && ((e) => open(e.currentTarget.open))}><summary><b>{title}</b><span>{line}</span></summary>{body}</details>;
  return <>
    <button className="plink pback" onClick={onBack}>← Olay listesi</button>
    <section className="psum pready" aria-labelledby="rd-h">
      <div><h1 id="rd-h">{d} depreme hazır mı?</h1><p>Deprem olmadan önce güçlendirilecek yerler.</p></div>
      <dl className="pnums">
        <div><dt>{OFFICIAL.length}</dt><dd>resmî toplanma alanı var.</dd></div>
        <div><dt>{rough(READY.far_people)}</dt><dd>kişi, en yakın alana 1 km'den uzakta oturuyor (%{pct(READY.far_people)}). {est}</dd></div>
        <div><dt>{rough(shore.people)}</dt><dd>kişi alçak kıyıda oturuyor (%{pct(shore.people)}); tsunami uyarısında yükseğe çıkmaları gerekir. {est}</dd></div>
        {exits && <div><dt>{exits.length}</dt><dd>yerleşimin tek araç yolu var; kapanırsa araç giremez.</dd></div>}
      </dl>
      <h2>Toplanma alanına uzak kalan yerler</h2>
      <ol className="pfront">{far.slice(0, all ? undefined : 8).map((f, k) => <li key={f.at.join()}><b>{k + 1}</b><div><button type="button" className="plink" onClick={() => go(f.at, 13)}>{f.name}</button></div><span>{rough(f.far)} kişi uzakta</span></li>)}</ol>
      {far.length > 8 && <button className="pbtn pbtn--s" onClick={() => setAll(!all)}>{all ? "İlk 8 yeri göster" : `Hepsini göster (${far.length})`}</button>}
    </section>
    <Areas info={info} list={areas} set={setAreas} district={d} add={add} go={go} />
    {box("Riskli zemin", "Hangi noktada zemin ölçülmüş, sonuç ne", <><p>Fethiye'de oturanların yaklaşık %{pct(READY.soft_people)} kadarı yumuşak ova zemininde {est}: neredeyse her yer aynı olduğu için bu, neresinin daha riskli olduğunu söylemez. Farkı ölçüm gösterir: haritadaki 40 sondajın {holes[0]} tanesinde sıvılaşma beklenmiyor, {holes[1]} tanesinde düşük, {holes[2]} tanesinde orta ya da yüksek. Sıvılaşan zemin kısa süre çamur gibi davranır, bina batabilir ya da yan yatabilir.</p></>, showGround)}
    {box("Kıyı ve tsunami", `Alçak kıyıda ${rough(shore.people)} kişi ve ${OFFICIAL.filter((a) => a.coast === "low").length} toplanma alanı var`, <ShoreReady info={info} district={d} go={go} />, showCoast)}
    {box("Hastane ve sağlık ocağı", `Haritada ${hospitals.length} yer kayıtlı`, siteList(hospitals))}
    {box("İtfaiye", `${stations.length} istasyon`, siteList(stations))}
    {box("Tek çıkışı olan yerler", exits ? `${exits.length} yerleşim, yolu kapanırsa araç giremez` : "Yükleniyor…", <p>{exits?.map((e, k) => <span key={e.at.join()}>{k > 0 && ", "}<button type="button" className="plink" onClick={() => go(e.at, 13)}>{e.name}</button></span>)}</p>, showExits)}
    <div className="papprove"><button className="pbtn pbtn--main" onClick={onQuake}>Deprem tatbikatı başlat</button></div>
  </>;
}
