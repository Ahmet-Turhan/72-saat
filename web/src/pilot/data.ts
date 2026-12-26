// Pilot ekranın verisi: harita bilgisi (scripts/build_pilot_map.py), olay kayıtları (/api/incidents) ve rüzgâr (/api/weather).
import { center, distanceTo, inside, kmBearing, windArea } from "./geo";
import type { DeptState, HelpNeed, Owner, Unit } from "./units";
export type { HelpNeed };
export interface Help { id: string; need: HelpNeed; open: boolean; at?: string }
export type LonLat = [number, number];
export type FacilityKey = "hospital" | "school" | "fire_station" | "lookout" | "hydrant" | "water_tank" | "pond" | "pharmacy" | "fuel" | "police" | "harbour" | "market" | "camp" | "bridge" | "past" | "heli";
/** [ad, tür, boylam, enlem, ilçe, yaklaşık yerleşik nüfus, en yoğun ayda bir gecede konaklayan (en az, en çok)] */
export type Place = [string, string, number, number, string | null, number | null, [number, number] | null];
interface Area { name: string; rings: LonLat[][] }
export interface MapInfo {
  osm_date: string; landcover_date: string; province: LonLat[][]; districts: Area[]; boundaries: Area[];
  visitors: { year: number; months: number[]; peak: number; districts: Record<string, number> };  // months: en yoğun aya oran
  places: Place[]; spots: [string, number, number][];  // mevki adları: yalnız haritada yazı
  facilities: Record<FacilityKey, [string | null, number, number, 1?][]>;  // sondaki 1: yeri yaklaşık (heli: pist değil, ölçüsü uyan saha)
}
export interface Wind { from_deg: number; kmh: number; source?: "manual" | "forecast"; gust_kmh?: number | null; temp_c?: number | null; humidity?: number | null; valid_at?: string; provider?: string }
/** Kaydedilecek rüzgâr: elle değer, "forecast" (değeri sunucu alır) ya da bilinmiyor. */
export type WindIn = { from_deg: number; kmh: number } | "forecast" | null;
export interface Forecast { provider: string; fetched_at: string; now: Wind & { valid_at: string }; hours: (Wind & { valid_at: string })[] }
export interface Road { id: string; at: LonLat; name: string | null; closed: boolean }
export interface PlanItem { id: string; title: string; who: Owner; state: "ok" | "off"; edited: boolean }
export interface LogEntry { at: string; role: string; identity_verified: boolean; kind: "open" | "wind" | "perimeter" | "road" | "plan" | "unit" | "task" | "close" | "quake" | "report" | "shore" | "drill" | "help" | "hood" | "seen"; hood?: Hood; seen?: { id: string; note: string | null }; help?: Help; drill?: string; sim?: string; shore?: "warning" | "none"; quake?: Quake; report?: Report; district?: string; unit?: Unit; task?: { id: string; state: "todo" | "doing" | "done" }; wind?: Wind | null; ring?: LonLat[] | null; road?: Road; items?: PlanItem[] }
/** Deprem: değerler AFAD/USGS listesinden ya da elle. Derinlik bilinmiyorsa null. */
export interface Quake { lon: number; lat: number; mag: number; depth_km: number | null; source: string; place?: string; at?: string | null }
export interface QuakeEvent { id: string; provider: string; at: string; mag: number; depth_km: number | null; lon: number; lat: number; place: string }
export type QuakeIn = { event: string } | { lon: number; lat: number; mag: number; depth_km: number | null };
export type ReportKind = "collapse" | "fire" | "smoke" | "flooded" | "landslide" | "trapped" | "unreached" | "ok";
export interface Rain { provider: string; fetched_at: string; hours: { valid_at: string; mm: number }[] }
/** Saha bildirimi. "p-" ile başlayan kimlik yerleşimin durumudur, diğerleri haritadaki işaretlerdir. */
export interface Report extends Told { id: string; at: LonLat; place: string; kind: ReportKind; open: boolean; ring?: LonLat[] | null; count?: number | null; people?: "yes" | "no" | "unknown" | null; note?: string | null }
/** Sunucunun eklediği: kim, ne zaman yazdı, masa ne zaman gördü, son yanıtı ne. Gönderirken yazılmaz. */
export interface Told { told?: string; role?: string; seen?: string | null; answer?: { at: string; note: string } | null }
export type HoodNeed = "medical" | "shelter" | "food" | "machine" | "carry" | "animal";
export type Works = "ok" | "bad" | null;
/** Muhtarın yazdığı mahalle durumu; sorulmayan boş kalır. */
export interface Hood extends Told { id: string; at: LonLat; place: string; road: Works; water: Works; power: Works; phone: Works; needs: HoodNeed[]; note: string | null; road_at?: LonLat | null }
export interface OwnArea { id: number; name: string; lon: number; lat: number }
export type DrillKey = "deprem" | "sel";
export interface CardPart { label: string; who: string | null; seconds: number | null; state: "ok" | "late" | "miss" | "open" }
export interface CardRow { id: string; title: string; state: "ok" | "late" | "miss" | "open"; parts: CardPart[]; tip: string }
/** Zamana karşı tatbikat (sunucu: drill.py). `news`: gelen olaylar; `card`: bitince karne. */
export interface Drill { scenario: DrillKey; title: string; total: number; target: number; elapsed: number; paused: boolean; news: { id: string; text: string; seconds: number; at: LonLat | null }[]; card: CardRow[] | null }
export interface Incident {
  drill: Drill | null;
  hazard: "wildfire" | "earthquake" | "flood"; quake: Quake | null; district: string | null; parent: number | null; reports: Report[];
  shore: { state: "warning" | "none"; at: string } | null;  // resmî tsunami uyarısı; boş: henüz sorulmadı
  id: number; mode: "drill"; lon: number; lat: number; started_at: string; created_at: string;
  wind: Wind | null; ring: LonLat[] | null; roads: Road[]; plan: LogEntry | null; closed: boolean;
  help: Help[]; hoods: Hood[]; units: Unit[]; progress: Record<string, { id: string; state: "todo" | "doing" | "done"; at: string }>; log: LogEntry[];
}

/** Günlüğe eklenen kayıt. */
export type Entry = { role?: string } & ({ kind: "wind"; wind: WindIn } | { kind: "perimeter"; ring: LonLat[] | null } | { kind: "road"; road: Road } | { kind: "plan"; items: PlanItem[] } | { kind: "unit"; unit: Unit } | { kind: "task"; task: { id: string; state: "todo" | "doing" | "done" } } | { kind: "close" } | { kind: "quake"; quake: QuakeIn } | { kind: "report"; report: Report } | { kind: "shore"; shore: "warning" | "none" } | { kind: "drill"; drill: "pause" | "resume" } | { kind: "help"; help: Help } | { kind: "hood"; hood: Hood } | { kind: "seen"; seen: { id: string; note: string | null } });

async function call<T>(url: string, body?: object, method = body ? "POST" : "GET"): Promise<T> {
  const r = await fetch(url, body ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { method });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
/** Saha ekranının telefonlara açık olup olmadığı; PIN yalnız masada görünür. */
export interface PhoneDoor { open: boolean; url: string | null; pin: string | null; phones: number; why: "tries" | "time" | null }
export const phoneApi = { get: () => call<PhoneDoor>("/api/phones"), open: () => call<PhoneDoor>("/api/phones", undefined, "POST"), close: () => call<PhoneDoor>("/api/phones", undefined, "DELETE"), login: (pin: string) => call<{ ok: boolean }>("/api/login", { pin }) };
export interface Hit { name: string; kind: string; area: string | null; lon: number; lat: number }
export interface SavedPlace { id: number; name: string; lon: number; lat: number; zoom: number }
/** Yer araması kendi sunucumuzdaki dizinde yapılır, yazılan metin dışarı gitmez. Haritanın ortasına yakın olan öne geçer. */
export async function search(q: string, near: LonLat | null, signal: AbortSignal): Promise<{ note: "number" | "similar" | null; results: Hit[] }> {
  const r = await fetch(`/api/search?${new URLSearchParams({ q: q.slice(0, 120), ...(near && { lon: near[0].toFixed(4), lat: near[1].toFixed(4) }) })}`, { signal });
  if (!r.ok) throw new Error(`search: ${r.status}`);
  return r.json();
}
export const placesApi = {
  list: () => call<SavedPlace[]>("/api/places"),
  add: (p: Omit<SavedPlace, "id">) => call<SavedPlace[]>("/api/places", p),
  remove: (id: number) => call<SavedPlace[]>(`/api/places/${id}`, undefined, "DELETE"),
};
/** Yol erişimi (sunucu, OSM yol ağı): one = tek çıkış, cut = kapanan yollar yüzünden araç yolu kalmadı, none = haritada araç yolu yok. track: toprak yol sayılırsa çıkış var. */
export interface Exit { name: string; at: LonLat; state: "one" | "cut" | "none"; track: boolean; road: { name: string | null; km: number; lines: LonLat[][] } | null }
export interface Access { osm_date: string; places: Exit[] }
/** Olay çevresindeki yerleşimlerin yol durumu; risk: tek çıkışı rüzgârın ittiği 5 km'lik dilimden geçenler. */
export interface Roads { osm_date: string; cut: Exit[]; risk: Exit[]; one: Exit[]; none: Exit[] }
export function roadsOf(a: Access, i: Pick<Incident, "ring" | "lon" | "lat" | "wind">, near: Near[]): Roads {
  const rank = (e: Exit) => near.findIndex((n) => n.at[0] === e.at[0] && n.at[1] === e.at[1]);
  const list = a.places.filter((e) => rank(e) >= 0).sort((p, q) => rank(p) - rank(q)), one = list.filter((e) => e.state === "one");
  const area = hasDir(i.wind) ? [windArea(shapeOf(i), i.wind.from_deg + 180, 5)] : null;
  // çizgi köşeleri seyrek olabilir: aralar 200 m'de bir yoklanır
  const hit = (l: LonLat[]) => l.some((p, k) => { if (!k) return inside(area!, p); const q = l[k - 1], n = Math.ceil(kmBearing(q, p).km / 0.2) || 1; return Array.from({ length: n }, (_, j) => (j + 1) / n).some((t) => inside(area!, [q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t])); });
  const risk = area ? one.filter((e) => e.road!.lines.some(hit)) : [];
  return { osm_date: a.osm_date, cut: list.filter((e) => e.state === "cut"), risk, one: one.filter((e) => !risk.includes(e)), none: list.filter((e) => e.state === "none") };
}
/** Açık yollar üzerinden uzaklıklar (sunucu, supply.py); süre yoktur. `line`: haritada gösterilecek yol. */
interface Reach { km: number; roads: string[]; line: LonLat[]; at: LonLat }
export type WaterKind = "lake" | "pool" | "hydrant" | "tank";
export interface Water extends Reach { kind: WaterKind; name: string | null; m2: number | null; manual: boolean; off_m: number }
export interface Station extends Reach { name: string; approx: boolean }
export interface WayOut { name: string; at: LonLat; to: string | null; km: number | null; danger_km: number | null; roads: string[]; line: LonLat[] }
export interface Supply { osm_date: string; approach: { at: LonLat; km: number; road: string | null } | null; water: Water[]; stations: Station[]; ways: WayOut[] }
export interface OwnWater { id: number; name: string; kind: WaterKind; lon: number; lat: number }
export const WATER: Record<WaterKind, string> = { lake: "Göl veya gölet", pool: "Yüzme havuzu", hydrant: "Hidrant", tank: "Su deposu" };
export const waterName = (info: MapInfo, w: Water) => (w.name ? (w.manual || w.kind === "lake" ? w.name : `${WATER[w.kind]} (${w.name})`) : `${WATER[w.kind]}, ${nearest(info, w.at)?.n[0]} yakınında`);
export const via = (roads: string[]) => (roads.length ? ` (${roads.join(", ")})` : "");
export const areaApi = {
  list: () => call<OwnArea[]>("/api/assembly"),
  add: (a: Omit<OwnArea, "id">) => call<OwnArea[]>("/api/assembly", a),
  remove: (id: number) => call<OwnArea[]>(`/api/assembly/${id}`, undefined, "DELETE"),
};
/** Hazırlık ekranındaki eksiğin durumu (sunucu: gaps.py). */
export interface GapState { key: string; state: "open" | "plan" | "done"; note: string | null; at: string }
export const gapApi = { list: () => call<GapState[]>("/api/gaps"), set: (g: Omit<GapState, "at">) => call<GapState[]>("/api/gaps", g, "PUT") };
/** Yeniden başlatılmamış eski sunucu yeni alanları göndermez: boş sayılır. */
const full = (l: DeptState[]) => l.map((d) => ({ ...d, stock: d.stock ?? {}, lacks: d.lacks ?? [], staff: d.staff ?? null, leave: d.leave ?? null, base: d.base ?? null }));
export const deptApi = { list: () => call<DeptState[]>("/api/depts").then(full), set: (d: Partial<Omit<DeptState, "at">> & Pick<DeptState, "name">) => call<DeptState[]>("/api/depts", d, "PUT").then(full) };
export const waterApi = {
  list: () => call<OwnWater[]>("/api/water"),
  add: (w: Omit<OwnWater, "id">) => call<OwnWater[]>("/api/water", w),
  remove: (id: number) => call<OwnWater[]>(`/api/water/${id}`, undefined, "DELETE"),
};
/** Herkes otobüse binerse kaç sefer: üst tahmin, 45 kişilik otobüs. */
export const busTrips = ({ pop, guests }: Near) => (pop == null && !guests ? null : Math.ceil(((pop ?? 0) + (guests?.[1] ?? 0)) / 45));
export const roadName = (e: Exit) => e.road?.name ?? "adı haritada yok";
/** Harita bilgisi ve ek katmanlar (scripts/build_layers.py). Ek dosya gelmezse harita yine açılır. */
export const loadInfo = async (): Promise<MapInfo> => {
  const [info, more] = await Promise.all([call<MapInfo>("/pilot/harita.json"), call<Partial<MapInfo["facilities"]>>("/pilot/yerler.json").catch(() => ({}))]);
  return { ...info, facilities: { ...info.facilities, ...more } };
};
/** İşarete dokununca açılan kartın bilgisi, "boylam,enlem" ile (scripts/build_layers.py). k: tür, t: telefon, h: çalışma saati, f: bilgiler, u: haber, w: alçak kıyıda. */
export interface SiteInfo { k?: string; t?: string; h?: string; f?: string[]; u?: string; w?: 1 }
export type Details = Partial<Record<FacilityKey, Record<string, SiteInfo>>>;
export const loadDetails = () => call<Details>("/pilot/bilgi.json");
export const api = {
  list: () => call<Incident[]>("/api/incidents"),
  get: (id: number) => call<Incident>(`/api/incidents/${id}`),
  drill: (scenario: DrillKey) => call<Incident>("/api/incidents/drill", { scenario }),
  open: (b: { mode: "drill"; started_at: string } & ({ lon: number; lat: number; wind: WindIn; parent?: number } | { hazard: "earthquake"; quake: QuakeIn; district: string } | { hazard: "earthquake"; lon: number; lat: number; district: string } | { hazard: "flood"; lon: number; lat: number; district: string })) => call<Incident>("/api/incidents", b),
  add: (id: number, b: Entry) => call<Incident>(`/api/incidents/${id}/log`, b),
  access: (id: number) => call<Access>(`/api/incidents/${id}/access`),
  supply: (id: number) => call<Supply>(`/api/incidents/${id}/supply`),
  rain: ([x, y]: LonLat) => call<Rain>(`/api/weather/rain?lon=${x}&lat=${y}`),
  quakes: () => call<{ events: QuakeEvent[]; failed: string[]; days: number }>("/api/quakes"),
  single: () => call<Access>("/api/roads/single"),
  tryRoads: (l: LonLat[]) => call<Record<"cut" | "one", Exit[]>>(`/api/roads/try?${l.map((p) => `at=${p.join()}`).join("&")}`),
  weather: ([x, y]: LonLat) => call<Forecast>(`/api/weather?lon=${x.toFixed(4)}&lat=${y.toFixed(4)}`),
};

const nf = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
export const num = (v: number) => nf.format(v);
/** Kişi tahminleri yuvarlanır (yanlış kesinlik vermesin). */
export const rough = (v: number) => nf.format(v >= 10000 ? Math.round(v / 500) * 500 : v >= 1000 ? Math.round(v / 100) * 100 : Math.round(v / 10) * 10);
export const span = (a: number, b: number) => (rough(a) === rough(b) ? `yaklaşık ${rough(a)}` : `${rough(a)}–${rough(b)}`);
/** Bir gecede o çevrede bulunan: yerleşik + olay ayında tesislerde konaklayan; veri yoksa öyle yazılır. */
export const people = ({ pop, guests }: Near) => (pop == null && !guests ? "kişi verisi yok" : `${span((pop ?? 0) + (guests?.[0] ?? 0), (pop ?? 0) + (guests?.[1] ?? 0))} kişi`);
export const split = ({ pop, guests }: Near) => (guests ? `${pop == null ? "" : `yerleşik ${rough(pop)}, `}tesislerde konaklayan ${span(...guests)}` : null);
const TZ = { timeZone: "Europe/Istanbul" } as const;
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", ...TZ });
export const monthOf = (iso: string) => Number(new Date(iso).toLocaleString("en-US", { month: "numeric", ...TZ })) - 1;
export const monthName = (iso: string) => new Date(iso).toLocaleString("tr-TR", { month: "long", ...TZ });
export const dayClock = (iso: string) => new Date(iso).toLocaleString("tr-TR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", ...TZ });

export const DIRS = ["kuzey", "kuzeydoğu", "doğu", "güneydoğu", "güney", "güneybatı", "batı", "kuzeybatı"];
const LOCAL = ["yıldız", "poyraz", "gündoğusu", "keşişleme", "kıble", "lodos", "günbatısı", "karayel"];
const forms = (n: string, d: string, i: string) => DIRS.map((x) => x + (x.endsWith("ey") ? n : x.endsWith("ğu") ? d : i));
const FROM = forms("den", "dan", "dan"), TO = forms("e", "ya", "ya"), IN = forms("inde", "sunda", "sında");
const sector = (deg: number) => Math.round((((deg % 360) + 360) % 360) / 45) % 8;
export const dirIn = (deg: number) => IN[sector(deg)];
/** Çok hafif rüzgârda yön sürekli değişir: 5 km/sa altında yön gösterilmez. */
export const CALM_KMH = 5;
export const hasDir = (w: Wind | null): w is Wind => !!w && w.kmh >= CALM_KMH;
export const windFrom = (w: Wind) => `${FROM[sector(w.from_deg)]} (${LOCAL[sector(w.from_deg)]})`;
export const windTo = (w: Wind) => TO[sector(w.from_deg + 180)];
export const WIND_OPTIONS = DIRS.map((_, i) => ({ deg: i * 45, label: `${FROM[i]} (${LOCAL[i]})` }));

export const windText = (w: Wind | null) => (!w ? "bilinmiyor" : (w.kmh >= CALM_KMH ? `${windFrom(w)}, ${num(Math.round(w.kmh))} km/sa` : `çok hafif (${num(Math.round(w.kmh))} km/sa), yönü belirsiz`) + (w.gust_kmh && w.gust_kmh >= w.kmh + 10 ? `, esinti ${num(Math.round(w.gust_kmh))}` : ""));

export interface Near { name: string; at: LonLat; district: string | null; pop: number | null; guests: [number, number] | null; km: number; deg: number; downwind: boolean }
/** Rüzgârın ittiği yön ±45°; rüzgâr bilinmiyorsa hiçbir yer işaretlenmez. */
export const NEAR_KM = 15;
/** Olayın çevresindeki yerleşimler, yakından uzağa. Konaklayan sayısı olayın ayına göre ölçeklenir; 20 kişiden azı yazılmaz. */
export function nearby(info: MapInfo, i: Pick<Incident, "ring" | "lon" | "lat" | "started_at">, wind: Wind | null, max = NEAR_KM): Near[] {
  const shape = shapeOf(i), f = info.visitors.months[monthOf(i.started_at)];
  const guests = (v: [number, number] | null): [number, number] | null => (v && v[1] * f >= 20 ? [v[0] * f, v[1] * f] : null);
  const c = center(shape), ahead = hasDir(wind) ? [windArea(shape, wind.from_deg + 180, NEAR_KM)] : null;
  return info.places
    // mahalleleri ayrı gösterilen ilçe merkezi adı (nüfussuz) listede yinelenmez
    .filter(([, kind, , , , pop]) => pop != null || !(kind === "town" || kind === "city"))
    .map(([name, , x, y, district, pop, vis]) => ({ name, at: [x, y] as LonLat, district, pop, guests: guests(vis), km: distanceTo(shape, [x, y]), deg: kmBearing(c, [x, y]).deg, downwind: !!ahead && inside(ahead, [x, y]) }))
    .filter((n) => n.km <= max).sort((a, b) => a.km - b.km);
}
export const shapeOf = (i: Pick<Incident, "ring" | "lon" | "lat">): LonLat[] => i.ring ?? [[i.lon, i.lat]];
/** Kısa uzaklık metre, uzunu kilometre yazılır. */
export const shortKm = (km: number) => (km < 0.975 ? `${Math.max(50, Math.round(km * 20) * 50)} m` : `${num(km)} km`);
export const distText = (n: Near) => (n.km === 0 ? "çizilen sınırın içinde" : n.km < 0.1 ? "yangının hemen yanında" : `yangının ${shortKm(n.km)} ${dirIn(n.deg)}`);

/** Rüzgâr önümüzdeki saatlerde belirgin değişiyor mu? İlk belirgin değişimi verir (yön ≥45° ya da hız ≥15 km/sa artış). */
const turn = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
export const differs = (w: Wind | null, n: Wind) => !w || n.kmh - w.kmh >= 15 || (n.kmh >= 10 && (!hasDir(w) || turn(n.from_deg, w.from_deg) >= 45));
/** Güncel tahmin üç günden eski tarihli olaya (ör. yaz tatbikatı) uygulanmaz. */
export const isOld = (iso: string) => Date.now() - new Date(iso).getTime() > 3 * 86_400_000;
export const nextShift = (w: Wind | null, f: Forecast | null) => (w && f ? f.hours.find((h) => differs(w, h)) ?? null : null);

/** Noktanın halk diliyle tarifi: en yakın yerleşim, ilçe, mesafe ve yön. */
export function nearest(info: MapInfo, p: LonLat) {
  let best: { n: Place; km: number; deg: number } | null = null;
  for (const n of info.places) { const d = kmBearing([n[2], n[3]], p); if (!best || d.km < best.km) best = { n, ...d }; }
  return best;
}
export function describe(info: MapInfo, p: LonLat): string {
  const best = nearest(info, p);
  if (!best) return "yeri bilinmiyor";
  const [name, , , , district] = best.n, full = district && district !== name ? `${name} (${district})` : name;
  return best.km < 0.3 ? `${full} merkezinde` : `${full} merkezinin ${shortKm(best.km)} ${dirIn(best.deg)}`;
}

/** `group`: katman penceresindeki başlık; `many`: çok sayıda, uzaktan yalnız küçük nokta görünür. */
export interface LayerInfo { key: FacilityKey; label: string; short: string; letter: string; group: "help" | "way" | "risk"; many?: true }
export const FACILITIES: LayerInfo[] = [
  { key: "hospital", label: "Hastane ve sağlık ocağı", short: "Hastane", letter: "H", group: "help" },
  { key: "school", label: "Okul", short: "Okul", letter: "O", group: "help" },
  { key: "fire_station", label: "İtfaiye", short: "İtfaiye", letter: "İ", group: "help" },
  { key: "pharmacy", label: "Eczane", short: "Eczane", letter: "E", group: "help", many: true },
  { key: "police", label: "Polis veya jandarma", short: "Polis, jandarma", letter: "P", group: "help" },
  { key: "market", label: "Market", short: "Market", letter: "M", group: "help", many: true },
  { key: "bridge", label: "Köprü", short: "Köprü", letter: "=", group: "way", many: true },
  { key: "heli", label: "Helikopter inebilecek yer", short: "Helikopter yeri", letter: "", group: "way" },
  { key: "harbour", label: "Liman veya iskele", short: "Liman, iskele", letter: "L", group: "way" },
  { key: "fuel", label: "Akaryakıt istasyonu", short: "Akaryakıt", letter: "B", group: "way", many: true },
  { key: "lookout", label: "Yangın gözetleme kulesi", short: "Gözetleme kulesi", letter: "K", group: "way" },
  { key: "pond", label: "Göl, gölet, baraj", short: "Göl ve baraj", letter: "S", group: "way" },
  { key: "water_tank", label: "Su deposu", short: "Su deposu", letter: "D", group: "way" },
  { key: "camp", label: "Kamp yeri", short: "Kamp yeri", letter: "Ç", group: "risk", many: true },
  { key: "past", label: "Geçmiş sel veya heyelan", short: "Geçmiş sel, heyelan", letter: "G", group: "risk" },
];
/** Kapalı yol adları; aynı yolda birden çok nokta varsa "(3 yerde)" yazılır. */
export function roadNames(roads: { name: string | null }[]): string[] {
  const n = new Map<string, number>();
  for (const r of roads) n.set(r.name ?? "adsız yol", (n.get(r.name ?? "adsız yol") ?? 0) + 1);
  return [...n].map(([name, k]) => (k > 1 ? `${name} (${k} yerde)` : name));
}
