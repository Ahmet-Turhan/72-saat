// Alçak kıyı verisi (scripts/build_coast.py): tsunamide boşaltılacak yerler ve yoldan en yakın yüksek yer. Dalga ve varış saati hesaplanmaz.
import { rough, span, type LonLat, type MapInfo } from "./data";
import raw from "./kiyi.json";

/** Yerleşim → alçak kıyıda oturan, tesislerde konaklayanların oradaki payı, yüksek yer (boylam, enlem, yoldan km), oraya 1 km'den uzak kişi. */
const COAST = raw as unknown as { places: Record<string, [number, number, [number, number, number] | null, number]>; areas_low: number[]; areas_high: number[]; facilities: Record<"hospital" | "fire_station" | "school", LonLat[]> };
const LOW = new Set(COAST.areas_low), HIGH = new Set(COAST.areas_high);
/** Resmî toplanma alanının kıyıya göre yeri: alçak kıyıda, yüksekte ya da ikisinin arasında. */
export type Level = "low" | "mid" | "high";
export const levelOf = (k: number): Level => (LOW.has(k) ? "low" : HIGH.has(k) ? "high" : "mid");
export const isLowSite = (key: "hospital" | "fire_station" | "school", at: LonLat) => COAST.facilities[key].some((p) => p.join() === at.join());
export const onCoast = (at: LonLat) => at.join() in COAST.places;

export interface ShorePlace { name: string; at: LonLat; people: number; guests: [number, number]; high: { at: LonLat; km: number } | null; far: number }
/** İlçenin alçak kıyısı, kalabalık yer önce. factor: ayın en yoğun aya oranı. */
export function shoreOf(info: MapInfo, district: string | null, factor: number): ShorePlace[] {
  return info.places.flatMap(([name, , x, y, d, , vis]) => {
    const c = COAST.places[`${x},${y}`];
    if (!c || d !== district) return [];
    const guests: [number, number] = vis ? [vis[0] * c[1] * factor, vis[1] * c[1] * factor] : [0, 0];
    return [{ name, at: [x, y] as LonLat, people: c[0], guests, high: c[2] && { at: [c[2][0], c[2][1]] as LonLat, km: c[2][2] }, far: c[3] }];
  }).sort((a, b) => b.people + b.guests[1] - a.people - a.guests[1]);
}
export const shoreSum = (l: ShorePlace[]) => ({ people: l.reduce((a, p) => a + p.people, 0), far: l.reduce((a, p) => a + p.far, 0), guests: [l.reduce((a, p) => a + p.guests[0], 0), l.reduce((a, p) => a + p.guests[1], 0)] as [number, number] });
export const shorePeople = (p: Pick<ShorePlace, "people" | "guests">) => `${p.guests[1] >= 20 ? span(p.people + p.guests[0], p.people + p.guests[1]) : `yaklaşık ${rough(p.people)}`} kişi`;
/** Haritada gösterilecek yüksek yerler; birkaç yerleşimin aynı olabilir. */
export const highPoints = (l: ShorePlace[]) => [...new Map(l.flatMap((p) => (p.high ? [[p.high.at.join(), p.high.at] as const] : []))).values()];
export const coastal = (info: MapInfo, district: string) => info.places.some((p) => p[4] === district && COAST.places[`${p[2]},${p[3]}`]);
