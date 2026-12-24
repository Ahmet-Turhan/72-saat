// Orman yangını veri paketi: hücreler, karar anlarındaki öncelik/tehdit, sıcak noktalar, su noktaları, hava aracı planı.
import type { LngLat } from "./data";

export interface FireValidation {
  auc_threat: number | null; auc_baseline: number | null;
  useful_share: { priority: number; threat_only: number } | null;
  exposure_share: { priority: number; threat_only: number } | null;
  dnbr_f1: number | null; reference_ha: number | null;
}

export interface FireMeta {
  name: string; role: "headline" | "hard_case" | "scenario"; hazard: "wildfire"; event: string; event_tr?: string | null;
  origin_utc: string; end_utc: string; bbox: [number, number, number, number]; horizon_h: number;
  cells: number; population: number | null; buildings_total: number | null;
  aircraft: Record<string, number>; validation: FireValidation | null;   // senaryoda doğrulama yok
  scenario: FireScenario | null;
}

export interface FireScenario { ignition_lonlat: LngLat; wind_to_deg: number; r_head_m_per_h?: number; lb?: number }

export interface FireCell {
  idx: number; id: string; ring: LngLat[]; c: LngLat;
  population: number; n_buildings: number; footprint_m2: number; road_m: number | null; c_access: number;
  first_h: number | null; effis_frac: number | null; dnbr_frac: number | null;
  c_population: number; c_buildings: number;   // istemcide 0..1 ölçeğe çevrilir (sunucuyla aynı: q99)
}

export type AirMethod = "priority" | "threat_only";
// [karar anı, araç, tip, hücre indisi, L/saat, su noktası indisi]
export type Sortie = [number, string, string, number, number, number];

export interface FireData {
  meta: FireMeta; step: number; times: number[]; cells: FireCell[];
  priority: Int16Array[]; threat: Int16Array[]; uncertainty: (number | null)[];
  hotspots: LngLat[]; hotspotH: number[]; water: LngLat[]; waterKind: string[];
  aircraft: Record<AirMethod, Sortie[]>; perimeter: LngLat[][]; daylight: [number, number];
}

const decode = (o: number[], flat: number[]): LngLat[] => {
  const out: LngLat[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push([o[0] + flat[i] / 1e6, o[1] + flat[i + 1] / 1e6]);
  return out;
};

/** Sunucudaki normalize ile aynı: pozitif değerlerin %99'luk dilimine bölünüp 1'de kırpılır. */
function normalize(v: number[]): number[] {
  const pos = v.filter((x) => x > 0).sort((a, b) => a - b);
  if (!pos.length) return v.map(() => 0);
  const k = 0.99 * (pos.length - 1), lo = Math.floor(k), hi = Math.ceil(k);
  const ref = pos[lo] + (pos[hi] - pos[lo]) * (k - lo);
  return v.map((x) => (ref > 0 ? Math.min(1, Math.max(0, x / ref)) : 0));
}

interface RawFire {
  origin: number[]; step_h: number; times: number[];
  cells: (Omit<FireCell, "idx" | "ring" | "c" | "c_population" | "c_buildings"> & { ring: number[]; c: number[] })[];
  priority: number[][]; threat: number[][]; uncertainty: (number | null)[];
  hotspots: number[]; hotspot_h: number[]; water: number[]; water_kind: string[];
  aircraft: Partial<Record<AirMethod, Sortie[]>>; perimeter: number[][]; daylight_utc: [number, number];
}

export async function fetchFire(meta: FireMeta): Promise<FireData> {
  const r = await fetch(`/api/areas/${encodeURIComponent(meta.name)}/fire`);
  if (!r.ok) throw new Error(`fire: ${r.status}`);
  const f = (await r.json()) as RawFire;
  const pop = normalize(f.cells.map((c) => c.population ?? 0));
  const bld = normalize(f.cells.map((c) => c.footprint_m2 ?? 0));   // bina bileşeni: taban alanı (sunucuyla aynı)
  const cells: FireCell[] = f.cells.map((c, idx) => ({
    ...c, idx, ring: decode(f.origin, c.ring), c: decode(f.origin, c.c)[0], c_population: pop[idx], c_buildings: bld[idx],
  }));
  return {
    meta, step: f.step_h, times: f.times, cells,
    priority: f.priority.map((a) => Int16Array.from(a)), threat: f.threat.map((a) => Int16Array.from(a)),
    uncertainty: f.uncertainty, hotspots: decode(f.origin, f.hotspots), hotspotH: f.hotspot_h,
    water: decode(f.origin, f.water), waterKind: f.water_kind,
    aircraft: { priority: f.aircraft.priority ?? [], threat_only: f.aircraft.threat_only ?? [] },
    perimeter: f.perimeter.map((p) => decode(f.origin, p)), daylight: f.daylight_utc,
  };
}

/** Zaman anındaki geçerli karar anının indisi (son yayımlanan öncelik). */
export const snapIndex = (d: FireData, t: number) => Math.max(0, Math.min(d.times.length - 1, Math.floor(t / d.step + 1e-9)));

export const burntBy = (c: FireCell, t: number) => c.first_h != null && c.first_h <= t;

/** EFFIS son sınırı ve dNBR yangın sonrasının bilgisidir: yalnız son karar anından itibaren gösterilir. */
export const afterEvent = (d: FireData, t: number) => t >= d.times[d.times.length - 1];

/** Hava araçları yalnız gün ışığında atış yapar. */
export function isDaylight(d: FireData, t: number): boolean {
  const u = new Date(Date.parse(d.meta.origin_utc) + t * 3600e3);
  const h = u.getUTCHours() + u.getUTCMinutes() / 60;
  return h >= d.daylight[0] && h < d.daylight[1];
}

export function sortiesAt(d: FireData, method: AirMethod, t: number): Sortie[] {
  const ts = d.times[snapIndex(d, t)];
  return d.aircraft[method].filter((s) => s[0] === ts);
}
