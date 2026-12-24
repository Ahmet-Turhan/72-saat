// Pusula ve rüzgâr yönü seçici. Harita hep kuzeye bakar, bu yüzden pusula dönmez.
import { WIND_OPTIONS, windTo } from "./data";

const SHORT = ["K", "KD", "D", "GD", "G", "GB", "B", "KB"];
/** K, D, G, B ve (rüzgâr belliyse) yangının itildiği yönü gösteren kırmızı ok. */
export function Compass({ to, size = 96 }: { to: number | null; size?: number }) {
  return <svg className="pcompass" viewBox="-60 -60 120 120" width={size} height={size} role="img" aria-label={to == null ? "Pusula: kuzey yukarıda" : `Pusula: kuzey yukarıda, ok rüzgârın yangını ittiği yönü gösterir`}>
    <circle r="57" className="pcompass__bg" />
    {Array.from({ length: 24 }, (_, i) => <line key={i} y1={-54} y2={i % 6 ? -50 : -46} transform={`rotate(${i * 15})`} className="pcompass__tick" />)}
    {[["K", 0, -31], ["D", 34, 6], ["G", 0, 43], ["B", -34, 6]].map(([t, x, y]) => <text key={t} x={x} y={y} textAnchor="middle" className={t === "K" ? "pcompass__n" : ""}>{t}</text>)}
    {to == null ? <path d="M0-24 7 6 0 1-7 6Z" className="pcompass__needle" /> : <path d="M0-52 13-26 5-28V26H-5V-28L-13-26Z" className="pcompass__go" transform={`rotate(${to})`} />}
  </svg>;
}
/** Küçük yön oku: listedeki yerin yangına göre hangi tarafta kaldığı. */
export const Dir = ({ deg }: { deg: number }) => <svg className="pdir" viewBox="-10 -10 20 20" width="18" height="18" aria-hidden="true"><path d="M0-8 6 7 0 3-6 7Z" transform={`rotate(${deg})`} /></svg>;

/** Kullanıcı km/sa bilmek zorunda değil: ağaçlara bakarak seçer (Beaufort ölçeğinden). */
const SPEEDS = [{ kmh: 10, t: "Hafif", d: "yapraklar kıpırdıyor" }, { kmh: 25, t: "Orta", d: "toz kalkıyor, ince dallar oynuyor" }, { kmh: 45, t: "Kuvvetli", d: "kalın dallar sallanıyor" }, { kmh: 65, t: "Çok kuvvetli", d: "ağaçlar sallanıyor, dal kırılıyor" }];
const GRID = [7, 0, 1, 6, -1, 2, 5, 4, 3];  // KB K KD / B · D / GB G GD
export function WindFields({ deg, kmh, set }: { deg: string; kmh: string; set: (deg: string, kmh: string) => void }) {
  return <div className="pwindf">
    <p id="wd-h"><strong>Rüzgâr hangi taraftan geliyor?</strong></p>
    <div className="pwindf__row"><div className="prose8" role="radiogroup" aria-labelledby="wd-h">
      {GRID.map((k) => (k < 0 ? <span key="c">{deg === "" ? <i>?</i> : <Dir deg={Number(deg) + 180} />}</span>
        : <button key={k} type="button" role="radio" aria-checked={deg === String(k * 45)} aria-label={WIND_OPTIONS[k].label} onClick={() => set(String(k * 45), kmh)}>{SHORT[k]}</button>))}
    </div>
      <p className="pnote">{deg === "" ? "Dumanın geldiği tarafı seçin. Duman doğuya gidiyorsa rüzgâr batıdan (B) geliyordur." : <><b>{WIND_OPTIONS[Number(deg) / 45].label}</b> esiyor, yangını <b>{windTo({ from_deg: Number(deg), kmh: 0 })}</b> iter.</>}</p></div>
    <p id="ws-h"><strong>Ne kadar kuvvetli?</strong></p>
    <div className="pspeeds" role="radiogroup" aria-labelledby="ws-h">{SPEEDS.map((s) => <button key={s.kmh} type="button" role="radio" aria-checked={kmh === String(s.kmh)} onClick={() => set(deg, String(s.kmh))}><b>{s.t}</b><small>{s.d}</small></button>)}</div>
    <label className="pfield pfield--row">Hızı biliyorsanız yazın <input type="number" inputMode="numeric" required min={0} max={200} value={kmh} onChange={(e) => set(deg, e.target.value)} /> km/saat</label>
  </div>;
}
