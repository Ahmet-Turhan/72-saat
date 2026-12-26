// Harita katmanları: görünüm, yerler, riskler. Görevli dokunmadıysa afete göre doğru katmanlar kendiliğinden açılır.
import { useRef, useState, type ReactNode } from "react";
import { FACILITIES, type FacilityKey, type LayerInfo } from "./data";
import { HeliIcon } from "./marks";
import { SiteList, type Site } from "./Sites";
import { COLORS, LAND, type Theme } from "./style";

export type LayerKey = "land" | "shade" | "low" | "ground" | "coast" | "people" | "single" | "areas" | FacilityKey;
export type LayerSet = Record<LayerKey, boolean>;
const RISKS: [LayerKey, string][] = [["people", "Nüfus yoğunluğu"], ["coast", "Alçak kıyı (tsunami)"], ["low", "Dereye yakın alçak yer (sel)"], ["ground", "Yumuşak ova zemini"]];

export function Layers({ on, set, sat, setSat, theme, sources, lost, count, rows, go, district }: { lost: boolean; count: (k: LayerKey) => number; rows: (k: LayerKey) => Site[]; go: (s: Site) => void; district: string | null; on: LayerSet; set: (k: LayerKey, v: boolean) => void; sat: boolean; setSat: (v: boolean) => void; theme: Theme; sources: () => void }) {
  const [list, setList] = useState<{ key: LayerKey; label: string } | null>(null), box = useRef<HTMLDetailsElement>(null);
  const tile = (k: LayerKey, label: string, mark: { letter?: ReactNode; swatch?: string }) => { const n = count(k); return <div key={k} className="ptilew"><label className={n ? "ptile ptile--n" : "ptile"}><input type="checkbox" checked={on[k]} onChange={(e) => set(k, e.target.checked)} />
    {mark.letter ? <b className={k === "areas" ? "pletter pletter--area" : "pletter"} aria-hidden="true">{mark.letter}</b> : mark.swatch && <i className={mark.swatch} aria-hidden="true" />}{label}</label>{n > 0 && <button type="button" className="ptile__n" title="Listeyi aç" aria-label={`${label}: ${n} yerin listesini aç`} onClick={() => { setList({ key: k, label }); set(k, true); }}>{n}<i aria-hidden="true">›</i></button>}</div>; };
  const group = (g: LayerInfo["group"]) => FACILITIES.filter((f) => f.group === g).map((f) => tile(f.key, f.short, { letter: f.key === "heli" ? <HeliIcon /> : f.letter }));
  if (list) return <details className="players" ref={box} open><summary>Katmanlar</summary><SiteList key={list.key} title={list.label} rows={rows(list.key)} district={district} back={() => setList(null)}
    go={(s) => { if (matchMedia("(max-width: 900px)").matches && box.current) box.current.open = false; go(s); }} /></details>;
  return <details className="players" ref={box}><summary>Katmanlar</summary><div>
    <h3>Görünüm</h3>
    <span className="pseg" role="group" aria-label="Harita görünümü"><button aria-pressed={!sat} onClick={() => setSat(false)}>Harita</button><button aria-pressed={sat} onClick={() => setSat(true)}>Uydu</button></span>{lost && <p className="pnote" role="status">Uydu görüntüsü yüklenemedi, internet bağlantısına bakın.</p>}
    <div className="ptiles">{!sat && tile("land", "Arazi örtüsü", {})}{tile("shade", "Dağ gölgesi", {})}</div>
    {!sat && on.land && <details className="pcolors"><summary>Arazi renkleri</summary><ul className="pland">{LAND.map((n, i) => <li key={n}><i style={{ background: COLORS[theme].land[i] }} />{n}</li>)}</ul></details>}
    <h3>Yardım yerleri</h3>
    <div className="ptiles ptiles--one">{tile("areas", "Toplanma alanı", { letter: "T" })}{group("help")}</div>
    <h3>Ulaşım, su ve yakıt</h3>
    <div className="ptiles ptiles--one">{group("way")}</div>
    <h3>Dikkat edilecek yerler</h3>
    <div className="ptiles ptiles--one">{tile("single", "Tek çıkışlı yollar", { swatch: "pkey__exit" })}{group("risk")}</div>
    <h3>Hesaplanan riskler <span className="src src--forecast">tahmin</span></h3>
    <div className="ptiles ptiles--one">{RISKS.map(([k, label]) => tile(k, label, { swatch: `pkey__${k}` }))}</div>
    <button type="button" className="plink" onClick={sources}>ⓘ Bunlar nereden geliyor?</button>
  </div></details>;
}
