// Panel veri paketi: indirme, koordinat çözme ve zaman anındaki durum hesabı.

export type LngLat = [number, number];

export interface AreaMeta {
  name: string; label?: string; label_tr?: string; role: "headline" | "hard_case" | "scenario"; hazard: string; event: string; event_tr?: string | null; origin_utc: string;
  bbox: [number, number, number, number]; damage_layer_h: number; damage_layer_utc: string; horizon_h: number;
  drones_from_h: number; teams_from_h: number; drones: number; teams: number; launch_points: number;
  endurance_min: number; usable_share: number; cells: number; buildings: number; buildings_total: number;
  population: number; exp_damaged: number; damaged_roads_removed: number; uncertainty_mean: number;
}

export interface Cell {
  idx: number; id: string; ring: LngLat[]; c: LngLat; driver: string;
  priority: number; priority_pre: number; uncertainty: number; drone_value: number;
  c_damage: number; c_population: number; c_access: number;
  cpre_shaking: number; cpre_population: number; cpre_buildings: number; cpre_access: number;
  u_model: number; u_no_image: number; u_alignment: number;
  exp_damaged: number; n_buildings: number; population: number; road_m: number | null; mmi_max: number;
  rank: number; rank_pre: number;
}

export interface Building { ring: LngLat[]; cls: number; p: number; conf: number; damaged: boolean; misaligned: boolean }

export interface Flight { drone: number; launch: number; start: number; end: number; failed: boolean; visits: [number, string, number, number][] }
export interface Trip { team: number; from: number; cell: number; depart: number; arrive: number; end: number }
export interface Plan { flights: Flight[]; trips: Trip[] }
export interface Timeline { damage_layer_h: number; horizon_h: number; launches: LngLat[]; n_cells: number; optimized: Plan; baseline: Plan }

export interface SimRuns { verify_wmean_h: number[]; verified_share_6h: number[]; verified_share_12h: number[]; team_wmean_h: number[]; team_share_72h: number[] }
export type Simulation = Record<"optimized" | "baseline", SimRuns>;

export interface AreaData { meta: AreaMeta; cells: Cell[]; buildings: Building[]; timeline: Timeline; sim: Simulation }

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json() as Promise<T>;
}

/** Bölgenin görünen adı; eski veri paketinde yoksa teknik ad. */
export const areaLabel = (a: AreaMeta, lang: string) => (lang === "tr" ? a.label_tr : undefined) ?? a.label ?? a.name;

export const fetchAreas = () => getJson<AreaMeta[]>("/api/areas");

/** PDF raporu üretir ve indirir. Saat yuvarlanmaz: hasar katmanının geldiği ana denk gelebilir. */
export async function downloadReport(area: string, lang: string, t: number): Promise<void> {
  const r = await fetch(`/api/areas/${encodeURIComponent(area)}/report.pdf?${new URLSearchParams({ lang, t: String(t) })}`);
  if (!r.ok) throw new Error(`report: ${r.status}`);
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = `72saat_${area}_T${t.toFixed(0)}_${lang}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// 1e-6 derece tamsayılar → [boylam, enlem]
const decode = (o: number[], flat: number[]): LngLat[] => {
  const out: LngLat[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push([o[0] + flat[i] / 1e6, o[1] + flat[i + 1] / 1e6]);
  return out;
};

export async function fetchArea(meta: AreaMeta): Promise<AreaData> {
  const base = `/api/areas/${encodeURIComponent(meta.name)}`;
  const [c, b, t, s] = await Promise.all([
    getJson<{ origin: number[]; cells: (Omit<Cell, "idx" | "ring" | "c"> & { ring: number[]; c: number[] })[] }>(`${base}/cells`),
    getJson<{ origin: number[]; rings: number[][]; cls: number[]; p: number[]; conf: number[]; flag: number[] }>(`${base}/buildings`),
    getJson<Omit<Timeline, "launches"> & { origin: number[]; launches: number[][] }>(`${base}/timeline`),
    getJson<Simulation>(`${base}/simulation`),
  ]);
  const cells: Cell[] = c.cells.map((x, idx) => ({ ...x, idx, ring: decode(c.origin, x.ring), c: decode(c.origin, x.c)[0] }));
  const buildings: Building[] = b.rings.map((r, i) => ({
    ring: decode(b.origin, r), cls: b.cls[i], p: b.p[i], conf: b.conf[i],
    damaged: (b.flag[i] & 1) === 1, misaligned: (b.flag[i] & 2) === 2,
  }));
  const timeline: Timeline = { ...t, launches: t.launches.map((l) => decode(t.origin, l)[0]) };
  // senaryo: hasar katmanı hiç gelmez (null → sonsuz)
  const dl = meta.damage_layer_h ?? Infinity;
  return { meta: { ...meta, damage_layer_h: dl }, cells, buildings, timeline: { ...timeline, damage_layer_h: dl }, sim: s };
}

// ---------- zaman anındaki durum ----------

export interface Waypoint { p: LngLat; t: number }
export interface DroneTrack { drone: number; flight: Flight; path: Waypoint[] }

/** Bir uçuşun yol noktaları: kalkış → (varış, görev bitişi) her hücre için → kalkış. */
export function flightPath(f: Flight, cells: Cell[], launches: LngLat[]): Waypoint[] {
  const home = launches[f.launch];
  const pts: Waypoint[] = [{ p: home, t: f.start }];
  for (const [ci, , arr, end] of f.visits) {
    pts.push({ p: cells[ci].c, t: arr }, { p: cells[ci].c, t: end });
  }
  pts.push({ p: home, t: f.end });
  return pts;
}

function lerp(path: Waypoint[], t: number): LngLat {
  if (t <= path[0].t) return path[0].p;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (t <= b.t) {
      const k = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
      return [a.p[0] + (b.p[0] - a.p[0]) * k, a.p[1] + (b.p[1] - a.p[1]) * k];
    }
  }
  return path[path.length - 1].p;
}

export type DroneStatus = "waiting" | "flying" | "ground" | "repair" | "done";
export interface DroneState { id: number; status: DroneStatus; pos: LngLat; battery: number | null; flight?: Flight; next?: Flight; cellsDone: number }
export type TeamStatus = "waiting" | "moving" | "working" | "idle";
export interface TeamState { id: number; status: TeamStatus; pos: LngLat; trip?: Trip; cellsDone: number }

/** Plan için önceden hesaplanan, zamandan bağımsız bilgiler. */
export interface PlanIndex {
  tracks: DroneTrack[];
  byDrone: Map<number, Flight[]>;
  byTeam: Map<number, Trip[]>;
  observedAt: Float64Array;   // hücrenin İHA ile ilk gözlendiği saat (yoksa Infinity)
  teamAt: Float64Array;       // ekibin hücreye vardığı saat
}

export function indexPlan(plan: Plan, cells: Cell[], launches: LngLat[]): PlanIndex {
  const observedAt = new Float64Array(cells.length).fill(Infinity);
  const teamAt = new Float64Array(cells.length).fill(Infinity);
  const byDrone = new Map<number, Flight[]>();
  const byTeam = new Map<number, Trip[]>();
  const tracks: DroneTrack[] = [];
  for (const f of plan.flights) {
    for (const [ci, , , end] of f.visits) observedAt[ci] = Math.min(observedAt[ci], end);
    (byDrone.get(f.drone) ?? byDrone.set(f.drone, []).get(f.drone)!).push(f);
    tracks.push({ drone: f.drone, flight: f, path: flightPath(f, cells, launches) });
  }
  for (const tr of plan.trips) {
    teamAt[tr.cell] = Math.min(teamAt[tr.cell], tr.arrive);
    (byTeam.get(tr.team) ?? byTeam.set(tr.team, []).get(tr.team)!).push(tr);
  }
  byDrone.forEach((v) => v.sort((a, b) => a.start - b.start));
  byTeam.forEach((v) => v.sort((a, b) => a.depart - b.depart));
  return { tracks, byDrone, byTeam, observedAt, teamAt };
}

export function droneStates(ix: PlanIndex, meta: AreaMeta, launches: LngLat[], t: number): DroneState[] {
  const out: DroneState[] = [];
  const perLaunch = Array.from({ length: launches.length }, (_, k) => Math.floor(meta.drones / launches.length) + (k < meta.drones % launches.length ? 1 : 0));
  let id = 0;
  for (let k = 0; k < launches.length; k++) {
    for (let j = 0; j < perLaunch[k]; j++, id++) {
      const fl = ix.byDrone.get(id) ?? [];
      const cur = fl.find((f) => f.start <= t && t <= f.end);
      const prev = [...fl].reverse().find((f) => f.end < t);
      const next = fl.find((f) => f.start > t);
      const cellsDone = fl.reduce((n, f) => n + f.visits.filter((v) => v[3] <= t).length, 0);
      if (cur) {
        const track = ix.tracks.find((x) => x.flight === cur)!;
        out.push({ id, status: "flying", pos: lerp(track.path, t), battery: 1 - ((t - cur.start) * 60) / meta.endurance_min, flight: cur, next, cellsDone });
      } else {
        const status: DroneStatus = t < meta.drones_from_h ? "waiting" : prev?.failed && next ? "repair" : next ? "ground" : fl.length ? "done" : "waiting";
        out.push({ id, status, pos: launches[k], battery: null, next, cellsDone });
      }
    }
  }
  return out;
}

export function teamStates(ix: PlanIndex, meta: AreaMeta, launches: LngLat[], cells: Cell[], t: number): TeamState[] {
  const place = (p: number): LngLat => (p < cells.length ? cells[p].c : launches[p - cells.length]);
  return Array.from({ length: meta.teams }, (_, id) => {
    const trips = ix.byTeam.get(id) ?? [];
    const cur = trips.find((x) => x.depart <= t && t < x.end);
    const cellsDone = trips.filter((x) => x.arrive <= t).length;
    const home = launches[id % launches.length];
    if (t < meta.teams_from_h) return { id, status: "waiting" as const, pos: home, cellsDone };
    if (!cur) {
      const last = [...trips].reverse().find((x) => x.end <= t);
      return { id, status: "idle" as const, pos: last ? cells[last.cell].c : home, cellsDone };
    }
    if (t < cur.arrive) {
      const k = (t - cur.depart) / Math.max(cur.arrive - cur.depart, 1e-6);
      const a = place(cur.from), b = cells[cur.cell].c;
      return { id, status: "moving" as const, pos: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] as LngLat, trip: cur, cellsDone };
    }
    return { id, status: "working" as const, pos: cells[cur.cell].c, trip: cur, cellsDone };
  });
}

/** Zaman anında hücrenin geçerli öncelik değeri (görüntü öncesi: ShakeMap ön tahmini). */
export const valueAt = (c: Cell, post: boolean) => (post ? c.priority : c.priority_pre);
