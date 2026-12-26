// Yalnız yazdırmada görünen form: onaylanmış son plan basılır, ekrandaki taslak değil.
import { Compass, Dir } from "./Compass";
import { shortKm, clock, dayClock, describe, dirIn, hasDir, monthName, nextShift, num, people, roadNames, split, windText, windTo, type Forecast, type Incident, type MapInfo, type Near, type Roads, type Supply, via, waterName } from "./data";
import { hectares } from "./geo";
import { PHASES, phaseOf } from "./tasks";
import { isExt, stateText, typeOf, unitName } from "./units";

const where = (n: Near) => (n.km === 0 ? "sınırın içinde" : n.km < 0.1 ? "hemen yanında" : `${shortKm(n.km)} ${dirIn(n.deg)}`);
const W_MM = 188, H_PX = 1036;  // A4 eksi kenar boşlukları (pilot.css @page), biraz pay ile
/** Uzun formu tek sayfaya sığacak kadar küçültür; okunurluk için en çok %20. Daha uzunsa ikinci sayfaya geçer. */
export function fitSheet(): void {
  const e = document.querySelector<HTMLElement>(".psheet");
  if (!e) return;
  let z = 1;
  e.style.zoom = ""; e.classList.add("psheet--measure");
  for (; z > 0.8; z -= 0.02) { e.style.width = `${W_MM / z}mm`; if (e.offsetHeight * z <= H_PX) break; }
  e.classList.remove("psheet--measure"); e.style.width = ""; e.style.zoom = String(Math.round(z * 100) / 100);
}

/** Görev ve araç tabloları, imza yeri: yangın ve deprem formunda ortak. */
export function SheetTasks({ incident: { plan, units, progress } }: { incident: Incident }) {
  const tasks = (plan?.items!.filter((t) => t.state === "ok") ?? []).sort((x, y) => phaseOf(x.id) - phaseOf(y.id));  // numara basılan sıraya göre
  return <>
    <h2>Görevler</h2>
    <table className="psheet__tasks"><thead><tr><th>No</th><th>Görev</th><th>Kim</th><th>Durum / saat</th></tr></thead>
      {PHASES.map((name, p) => { const list = tasks.filter((t) => phaseOf(t.id) === p); return list.length > 0 && <tbody key={name}><tr className="psheet__phase"><th colSpan={4}>{name}</th></tr>
        {list.map((t) => { const s = progress[t.id]; return <tr key={t.id}><td>{tasks.indexOf(t) + 1}</td><td>{t.title}</td><td>{t.who}</td><td>{s && s.state !== "todo" && `${s.state === "done" ? "Bitti" : "Başladı"} ${clock(s.at)}`}</td></tr>; })}</tbody>; })}</table>
    {units.length > 0 && <><h2>Birimler ve istenen destek</h2><table className="psheet__tasks"><thead><tr><th>Birim veya araç</th><th>İş / kurum</th><th>Yer</th><th>Durum / saat</th></tr></thead><tbody>{units.map((u) => <tr key={u.id}><td>{unitName(u)}</td><td>{isExt(u) ? u.owner : typeOf(u.type).label}</td><td>{u.place}</td><td>{stateText(u)}{u.reply ? ` (${u.reply})` : ""} {clock(u.at!)}</td></tr>)}</tbody></table></>}
    <div className="psheet__sign"><p>Hazırlayan (görev, imza)</p><p>Teslim alan (görev, imza, saat)</p></div>
  </>;
}

export function Sheet({ info, incident, near, roads: exits, supply, forecast, shot, sat }: { info: MapInfo; incident: Incident; near: Near[]; roads: Roads | null; supply: Supply | null; forecast: Forecast | null; shot: string | null; sat: boolean }) {
  const { plan, wind: w, ring, roads } = incident, a = near[0], next = nextShift(w, forecast), front = near.filter((n) => n.downwind), to = hasDir(w) ? w.from_deg + 180 : null;
  return <article className="psheet">
    <header><div><p className="psheet__kind">Orman yangını durum ve görev formu</p><h1>Yangın {describe(info, [incident.lon, incident.lat])}</h1></div>
      <p className="psheet__mode"><strong>TATBİKAT</strong>gerçek olay değil</p></header>
    <dl className="psheet__facts">
      <div><dt>Kayıt no ve başlangıç</dt><dd>{incident.id} · {dayClock(incident.started_at)}</dd></div>
      <div><dt>Rüzgâr</dt><dd>{windText(w)}</dd><small>{w && (w.source === "forecast" ? `hava tahmini, saat ${clock(w.valid_at!)}` : "elle girildi")}</small></div>
      <div><dt>Rüzgârın yangını ittiği yön</dt><dd>{to == null ? "bilinmiyor" : windTo(w!)}</dd><small>{to != null && (front.length ? `önünde ${front.slice(0, 3).map((n) => n.name).join(", ")}` : "15 km içinde yerleşim yok")}</small></div>
      <div><dt>En yakın yerleşim</dt><dd>{a ? `${a.name}, ${where(a)}` : "15 km içinde yok"}</dd><small>{a && `${people(a)}${split(a) ? ` (${split(a)})` : ""}`}</small></div>
    </dl>
    {(next || roads.length > 0 || ring || !!exits?.cut.length || !!exits?.risk.length) && <ul className="psheet__alert">
      {next && <li><strong>Saat {clock(next.valid_at)} civarında rüzgâr değişebilir:</strong> {windText(next)} (tahmin).</li>}
      {roads.length > 0 && <li><strong>Kapalı yollar:</strong> {roadNames(roads).join(", ")}.</li>}
      {!!exits?.cut.length && <li><strong>Araç yolu kalmayan yerler (açık haritaya göre):</strong> {exits.cut.map((e) => e.name + (e.track ? " (toprak yol var, durumu bilinmiyor)" : "")).join(", ")}.</li>}
      {!!exits?.risk.length && <li><strong>Tek çıkışı rüzgâr yönünde kalan yerler (açık haritaya göre):</strong> {exits.risk.map((e) => e.name + (e.road?.name ? ` (${e.road.name})` : "")).join(", ")}.</li>}
      {ring && <li>Elle çizilen yangın alanı yaklaşık {num(Math.round(hectares(ring)))} hektar.</li>}</ul>}
    <div className="psheet__mid">
      <figure>{shot && <img src={shot} alt="Olay haritası" />}<Compass to={to} size={58} /><figcaption>Boyalı dilim rüzgârın ittiği yöndür, yayılma tahmini değildir.</figcaption></figure>
      <div><h2>Yakındaki yerleşimler</h2><table><tbody>{near.slice(0, 6).map((n) => <tr key={`${n.name}${n.km}`}><td><Dir deg={n.deg} /></td><td><strong>{n.name}</strong>{n.downwind && <small> rüzgâr yönünde</small>}<br />{where(n)}, {people(n)}</td></tr>)}</tbody></table></div>
    </div>
    {supply && <dl className="psheet__facts psheet__reach">
      <div><dt>En yakın su ve itfaiye (açık yoldan)</dt>{supply.water.slice(0, 2).map((x) => <dd key={x.at.join()}>{waterName(info, x)}: {shortKm(x.km)}</dd>)}{supply.stations.slice(0, 1).map((x) => <dd key={x.name}>{x.name}: {shortKm(x.km)}{x.approx ? " (yeri yaklaşık)" : ""}</dd>)}
        {!supply.water.length && <dd>Haritada yakın su kaydı yok</dd>}<small>{supply.approach && supply.approach.km >= 0.3 ? `Araçla en çok ${shortKm(supply.approach.km)} yakınına gidiliyor. ` : ""}Suyun alınabildiği doğrulanmalı.</small></div>
      <div><dt>Çıkış yolları (tahliye hazırlığı)</dt>{supply.ways.slice(0, 3).map((x) => <dd key={x.at.join()}>{x.name}: {x.km == null ? "açık araç yolu yok" : `${x.to} yönüne ${shortKm(x.km)}${via(x.roads.slice(0, 1))}`}</dd>)}
        {!supply.ways.length && <dd>5 km içinde, rüzgâr yönünde yerleşim yok</dd>}<small>Açık haritaya göre, sahada doğrulanmadı.</small></div>
    </dl>}
    <SheetTasks incident={incident} />
    <p className="psheet__foot">Prototip, operasyonel kullanım için değildir. Plan onayı: {plan ? `${dayClock(plan.at)}, ${plan.role}, kimlik doğrulanmadı` : "yok"}. Tahliye kararı kaymakamlığın, söndürme yönetimi orman idaresinindir. Kişi sayıları tahmindir: yerleşik nüfus ve {monthName(incident.started_at)} ayında tesislerde konaklayanlar; ikinci konut, günübirlikçi ve kayıtsız kiralık ev dahil değil. Kaynaklar: Meta HRSL; Kültür ve Turizm Bakanlığı {info.visitors.year}; © OpenStreetMap (ODbL); ESA WorldCover 2021; Mapzen/AWS; Open-Meteo{sat ? "; Sentinel-2 cloudless 2024 EOX (CC BY-NC-SA 4.0)" : ""}.</p>
  </article>;
}
