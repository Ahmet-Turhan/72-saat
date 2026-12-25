// Depreme hazırlık verisi (scripts/build_readiness.py): resmî toplanma alanları, onlara uzak oturanlar, yumuşak ova zemini, sondajlar.
import { nearest, num, rough, type Access, type Exit, type LonLat, type MapInfo, type OwnArea } from "./data";
import { kmBearing } from "./geo";
import { levelOf, type Level } from "./coast";
import { inDistrict } from "./quakeLogic";
import raw from "./hazirlik.json";

interface Ready {
  district: string; list_date: string; people: number; far_people: number; soft_people: number;
  areas: [string, string, number, number, 0 | 1][]; odd: number[];   // ad, mahalle, boylam, enlem, yumuşak zeminde mi; odd: yeri mahallesinin dışına düşenler
  far: Record<string, number>; soft: Record<string, number>;         // yerleşim → kişi
  soft_facilities: Record<"hospital" | "fire_station" | "school", LonLat[]>;
  boreholes: [number, number, 0 | 1 | 2][];                          // sıvılaşma: yok, düşük, orta ve üstü
}
export const READY = raw as unknown as Ready;
/** Toplanma alanı: resmî listeden (hood dolu) ya da görevlinin eklediği (own: kayıt numarası). */
export interface SafeArea { name: string; hood: string | null; lon: number; lat: number; soft: boolean; own?: number; coast?: Level }   // coast: yalnız resmî alanlarda bilinir
export const OFFICIAL: SafeArea[] = READY.areas.map(([name, hood, lon, lat, soft], k) => ({ name, hood, lon, lat, soft: !!soft, coast: levelOf(k) }));
export const ODD = READY.odd.map((k) => OFFICIAL[k]);
export const LIST_DATE = new Date(`${READY.list_date}T12:00:00Z`).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
export const withOfficial = (own: OwnArea[]): SafeArea[] => [...OFFICIAL, ...own.map((a) => ({ name: a.name, hood: null, lon: a.lon, lat: a.lat, soft: false, own: a.id }))];
export const areaName = (a: SafeArea) => (a.hood ? `${a.name} (${a.hood})` : a.name);
/** Resmî listesi eklenen ilçe: yalnız burada "alan yok" ya da "uzak" denebilir. */
export const isListed = (district: string | null) => district === READY.district;

export function nearestArea(list: SafeArea[], p: LonLat): { a: SafeArea; km: number } | null {
  let best: { a: SafeArea; km: number } | null = null;
  for (const a of list) { const { km } = kmBearing(p, [a.lon, a.lat]); if (!best || km < best.km) best = { a, km }; }
  return best;
}
export const shortKm = (km: number) => (km < 0.975 ? `${Math.max(50, Math.round(km * 20) * 50)} m` : `${num(km)} km`);
/** Yerleşimde oturanların yarısından çoğu yumuşak ova zemininde mi (tahmin). */
export const onSoft = (at: LonLat, pop: number | null) => !!pop && (READY.soft[at.join()] ?? 0) >= pop / 2;

export interface FarPlace { name: string; at: LonLat; far: number }
/** En yakın toplanma alanı 1 km'den uzakta kalan kişi sayısına göre yerleşimler. */
export const farPlaces = (info: MapInfo): FarPlace[] => info.places.filter((p) => p[4] === READY.district && READY.far[`${p[2]},${p[3]}`])
  .map((p) => ({ name: p[0], at: [p[2], p[3]] as LonLat, far: READY.far[`${p[2]},${p[3]}`] })).sort((a, b) => b.far - a.far);

export interface Site { name: string; at: LonLat; soft: boolean }
export function sites(info: MapInfo, key: "hospital" | "fire_station", district: string | null): Site[] {
  const soft = new Set(READY.soft_facilities[key].map(String));
  return info.facilities[key].filter(([, x, y]) => inDistrict(info, district, [x, y])).map(([name, x, y]) => ({ name: name ?? `Adı haritada yok, ${nearest(info, [x, y])?.n[0]} yakını`, at: [x, y] as LonLat, soft: soft.has(`${x},${y}`) }))
    .sort((a, b) => order(a.name) - order(b.name));   // önce devlet hastanesi, sonra adı bilinen diğerleri
}
const order = (n: string) => (/devlet/i.test(n) ? 0 : /hastane|hospital/i.test(n) ? 1 : n.startsWith("Adı ") ? 3 : 2);
export const singleIn = (info: MapInfo, single: Access, district: string): Exit[] => { const by = new Map(info.places.map((p) => [`${p[2]},${p[3]}`, p])); return single.places.filter((e) => by.get(e.at.join())?.[4] === district).sort((a, b) => (by.get(b.at.join())?.[5] ?? 0) - (by.get(a.at.join())?.[5] ?? 0)); };
/** Seçilen ilçenin özeti: büyüklük bilinmese de verilebilen bilgiler. */
export function regionOf(info: MapInfo, district: string, own: OwnArea[]) {
  const places = info.places.filter((p) => p[4] === district && p[5]), sum = (f: (p: (typeof places)[number]) => number) => places.reduce((a, p) => a + f(p), 0);
  return { people: rough(sum((p) => p[5]!)), soft: rough(sum((p) => READY.soft[`${p[2]},${p[3]}`] ?? 0)), hospitals: sites(info, "hospital", district), stations: sites(info, "fire_station", district),
    areas: withOfficial(own).filter((a) => inDistrict(info, district, [a.lon, a.lat])).length };
}
