// Harita katmanları: görünüm, yerler, riskler. Görevli dokunmadıysa afete göre doğru katmanlar kendiliğinden açılır.
import { FACILITIES, type FacilityKey } from "./data";
import { COLORS, LAND, type Theme } from "./style";

export type LayerKey = "land" | "shade" | "low" | "ground" | "coast" | "areas" | FacilityKey;
export type LayerSet = Record<LayerKey, boolean>;
const RISKS: [LayerKey, string][] = [["coast", "Alçak kıyı (tsunami)"], ["low", "Dereye yakın alçak yer (sel)"], ["ground", "Yumuşak ova zemini"]];

export function Layers({ on, set, sat, setSat, theme, sources }: { on: LayerSet; set: (k: LayerKey, v: boolean) => void; sat: boolean; setSat: (v: boolean) => void; theme: Theme; sources: () => void }) {
  const tile = (k: LayerKey, label: string, mark: { letter?: string; swatch?: string }) => <label key={k} className="ptile"><input type="checkbox" checked={on[k]} onChange={(e) => set(k, e.target.checked)} />
    {mark.letter ? <b className={k === "areas" ? "pletter pletter--area" : "pletter"} aria-hidden="true">{mark.letter}</b> : mark.swatch && <i className={mark.swatch} aria-hidden="true" />}{label}</label>;
  return <details className="players"><summary>Katmanlar</summary><div>
    <h3>Görünüm</h3>
    <span className="pseg" role="group" aria-label="Harita görünümü"><button aria-pressed={!sat} onClick={() => setSat(false)}>Harita</button><button aria-pressed={sat} onClick={() => setSat(true)}>Uydu</button></span>
    <div className="ptiles">{!sat && tile("land", "Arazi örtüsü", {})}{tile("shade", "Dağ gölgesi", {})}</div>
    {!sat && on.land && <details className="pcolors"><summary>Arazi renkleri</summary><ul className="pland">{LAND.map((n, i) => <li key={n}><i style={{ background: COLORS[theme].land[i] }} />{n}</li>)}</ul></details>}
    <h3>Yerler</h3>
    <div className="ptiles">{tile("areas", "Toplanma alanı", { letter: "T" })}{FACILITIES.map((f) => tile(f.key, f.short, { letter: f.letter }))}</div>
    <h3>Riskler <span className="src src--forecast">tahmin</span></h3>
    <div className="ptiles ptiles--one">{RISKS.map(([k, label]) => tile(k, label, { swatch: `pkey__${k}` }))}</div>
    <button type="button" className="plink" onClick={sources}>ⓘ Bunlar nereden geliyor?</button>
  </div></details>;
}
