// Helikopterin inebileceği yerler (scripts/build_layers.py): pistler ve ölçüsü uyan futbol sahaları. İnişe pilot karar verir.
import { shortKm, type LonLat, type MapInfo } from "./data";
import { kmBearing } from "./geo";
import { OFFICIAL } from "./readiness";

export const HELI_KM = 3;   // yerleşimin "yakını": kendi seçimimiz
export interface HeliSite { name: string; at: LonLat; pad: boolean; km: number }
export function heliNear(info: MapInfo, p: LonLat): HeliSite | null {
  let best: HeliSite | null = null;
  for (const [name, x, y, field] of info.facilities.heli ?? []) { const { km } = kmBearing(p, [x, y]); if (!best || km < best.km) best = { name: name!, at: [x, y], pad: !field, km }; }
  return best;
}
export const heliText = (h: HeliSite) => `${h.name}, ${shortKm(h.km)}`;
/** Aynı zamanda resmî toplanma alanı olan sahalar: kalabalıkken helikopter inemez. */
export const heliCrowded = (info: MapInfo): { name: string; at: LonLat; area: string }[] => (info.facilities.heli ?? []).flatMap(([name, x, y, field]) => {
  const a = field && OFFICIAL.find((o) => kmBearing([x, y], [o.lon, o.lat]).km < 0.1);
  return a ? [{ name: name!, at: [x, y] as LonLat, area: a.name }] : [];
});
/** Araç yolu kalmayan yerin satırına eklenen bilgi. */
export function Heli({ info, at }: { info: MapInfo; at: LonLat }) { const h = heliNear(info, at); return h && <> Helikopter için en yakın yer: {heliText(h)}.</>; }
