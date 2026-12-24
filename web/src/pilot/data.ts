// Pilot ekranın verisi: harita bilgisi (scripts/build_pilot_map.py), olay kayıtları (/api/incidents) ve rüzgâr (/api/weather).
import { center, distanceTo, inside, kmBearing, windArea } from "./geo";
export type LonLat = [number, number];
export type FacilityKey = "hospital" | "school" | "fire_station" | "hydrant" | "water_tank" | "pond";
/** [ad, tür, boylam, enlem, ilçe, yaklaşık yerleşik nüfus, en yoğun ayda bir gecede konaklayan (en az, en çok)] */
export type Place = [string, string, number, number, string | null, number | null, [number, number] | null];
interface Area { name: string; rings: LonLat[][] }
export interface MapInfo {
  osm_date: string; landcover_date: string; province: LonLat[][]; districts: Area[]; boundaries: Area[];
  visitors: { year: number; months: number[]; peak: number; districts: Record<string, number> };  // months: en yoğun aya oran
  places: Place[]; facilities: Record<FacilityKey, [string | null, number, number][]>;
}
export interface Wind { from_deg: number; kmh: number; source?: "manual" | "forecast"; gust_kmh?: number | null; valid_at?: string; provider?: string }
/** Kaydedilecek rüzgâr: elle değer, "forecast" (değeri sunucu alır) ya da bilinmiyor. */
export type WindIn = { from_deg: number; kmh: number } | "forecast" | null;
export interface Forecast { provider: string; fetched_at: string; now: Wind & { valid_at: string }; hours: (Wind & { valid_at: string })[] }
export interface Road { id: string; at: LonLat; name: string | null; closed: boolean }
export interface PlanItem { id: string; title: string; who: string; state: "ok" | "off"; edited: boolean }
export interface LogEntry { at: string; role: string; identity_verified: boolean; kind: "open" | "wind" | "perimeter" | "road" | "plan" | "close"; wind?: Wind | null; ring?: LonLat[] | null; road?: Road; items?: PlanItem[] }
export interface Incident {
  id: number; mode: "drill"; lon: number; lat: number; started_at: string; created_at: string;
  wind: Wind | null; ring: LonLat[] | null; roads: Road[]; plan: LogEntry | null; closed: boolean; log: LogEntry[];
}

async function call<T>(url: string, body?: object): Promise<T> {
  const r = await fetch(url, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
export const loadInfo = () => call<MapInfo>("/pilot/harita.json");
export const api = {
  list: () => call<Incident[]>("/api/incidents"),
  open: (b: { mode: "drill"; lon: number; lat: number; started_at: string; wind: WindIn }) => call<Incident>("/api/incidents", b),
  add: (id: number, b: { kind: "wind"; wind: WindIn } | { kind: "perimeter"; ring: LonLat[] | null } | { kind: "road"; road: Road } | { kind: "plan"; items: PlanItem[] } | { kind: "close" }) => call<Incident>(`/api/incidents/${id}/log`, b),
  weather: ([x, y]: LonLat) => call<Forecast>(`/api/weather?lon=${x.toFixed(4)}&lat=${y.toFixed(4)}`),
};

const nf = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
export const num = (v: number) => nf.format(v);
/** Kişi tahminleri yuvarlanır (yanlış kesinlik vermesin). */
const rough = (v: number) => nf.format(v >= 10000 ? Math.round(v / 500) * 500 : v >= 1000 ? Math.round(v / 100) * 100 : Math.round(v / 10) * 10);
const span = (a: number, b: number) => (rough(a) === rough(b) ? `yaklaşık ${rough(a)}` : `${rough(a)}–${rough(b)}`);
/** Bir gecede o çevrede bulunan: yerleşik + olay ayında tesislerde konaklayan; veri yoksa öyle yazılır. */
export const people = ({ pop, guests }: Near) => (pop == null && !guests ? "kişi verisi yok" : `${span((pop ?? 0) + (guests?.[0] ?? 0), (pop ?? 0) + (guests?.[1] ?? 0))} kişi`);
export const split = ({ pop, guests }: Near) => (guests ? `${pop == null ? "" : `yerleşik ${rough(pop)}, `}tesislerde konaklayan ${span(...guests)}` : null);
const TZ = { timeZone: "Europe/Istanbul" } as const;
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", ...TZ });
const monthOf = (iso: string) => Number(new Date(iso).toLocaleString("en-US", { month: "numeric", ...TZ })) - 1;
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

export interface Near { name: string; district: string | null; pop: number | null; guests: [number, number] | null; km: number; deg: number; downwind: boolean }
/** Rüzgârın ittiği yön ±45°; rüzgâr bilinmiyorsa hiçbir yer işaretlenmez. */
export const NEAR_KM = 15;
/** Olayın çevresindeki yerleşimler, yakından uzağa. Konaklayan sayısı olayın ayına göre ölçeklenir; 20 kişiden azı yazılmaz. */
export function nearby(info: MapInfo, i: Pick<Incident, "ring" | "lon" | "lat" | "started_at">, wind: Wind | null): Near[] {
  const shape = shapeOf(i), f = info.visitors.months[monthOf(i.started_at)];
  const guests = (v: [number, number] | null): [number, number] | null => (v && v[1] * f >= 20 ? [v[0] * f, v[1] * f] : null);
  const c = center(shape), ahead = hasDir(wind) ? [windArea(shape, wind.from_deg + 180, NEAR_KM)] : null;
  return info.places
    // mahalleleri ayrı gösterilen ilçe merkezi adı (nüfussuz) listede yinelenmez
    .filter(([, kind, , , , pop]) => pop != null || !(kind === "town" || kind === "city"))
    .map(([name, , x, y, district, pop, vis]) => ({ name, district, pop, guests: guests(vis), km: distanceTo(shape, [x, y]), deg: kmBearing(c, [x, y]).deg, downwind: !!ahead && inside(ahead, [x, y]) }))
    .filter((n) => n.km <= NEAR_KM).sort((a, b) => a.km - b.km);
}
export const shapeOf = (i: Pick<Incident, "ring" | "lon" | "lat">): LonLat[] => i.ring ?? [[i.lon, i.lat]];
export const distText = (n: Near) => (n.km === 0 ? "çizilen sınırın içinde" : `yangının ${num(n.km)} km ${dirIn(n.deg)}`);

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
  return best.km < 0.3 ? `${full} merkezinde` : `${full} merkezinin ${num(best.km)} km ${dirIn(best.deg)}`;
}

// ---------- önerilen işler: yalnız belediyenin yapabileceği işler ----------
export interface Task { id: string; title: string; why: string; alt: string; who: string }
export const DUTIES = ["Nöbetçi görevli", "Zabıta", "Fen İşleri", "Ulaşım", "Basın", "Muhtar"];
const OLUDENIZ: LonLat = [29.14025, 36.57089];
export function proposeTasks(i: Incident, near: Near[]): Task[] {
  const p: LonLat = [i.lon, i.lat], wind = i.wind;
  const [a, b] = near, t: Task[] = [{
    id: "haber", who: "Nöbetçi görevli", title: "112'yi ve orman idaresini ara, yangının yerini doğrulat",
    why: "Orman yangınını orman idaresi yönetir. Haberin onlara ulaştığından emin olmadan başka iş başlamaz.",
    alt: "Hatlar meşgulse kaymakamlık üzerinden ilet" }];
  if (!wind) t.push({
    id: "ruzgar", who: "Nöbetçi görevli", title: "Rüzgârın yönünü ve hızını öğren, ekrana gir",
    why: "Rüzgâr girilmeden hangi yerleşimlerin rüzgâr yönünde kaldığı gösterilemez.", alt: "Muhtardan dumanın gittiği yönü sor" });
  if (a) t.push({
    id: "muhtar", who: "Nöbetçi görevli", title: `${a.name} muhtarını ara, mahalle tankerini hazır tutmasını iste`,
    why: `Yangına en yakın yerleşim ${a.name} (${distText(a)}). Muhtarlığa verilmiş tanker varsa sevkinden muhtar sorumlu.`,
    alt: b ? `${b.name} muhtarını ara, tankerini desteğe hazırlat` : "En yakın itfaiye grubundan su desteği iste" }, {
    id: "tahliye", who: "Ulaşım", title: `Kaymakamlığa bilgi ver, ${a.name} için otobüs hazır beklet`,
    why: `${a.name} çevresinde bir gecede ${people(a)}${a.guests ? ` (${monthName(i.started_at)} ayı; ${split(a)})` : ""}. Tahliye kararı kaymakamlığındır.`,
    alt: "Yalnız yaşlı, engelli ve araçsız kişiler için küçük araç hazırla" });
  t.push({
    id: "toplanma", who: "Zabıta", title: "Toplanma yerini belirle ve aç",
    why: "Toplanma yeri listesi sistemde yok. Rüzgârın tersinde, yola yakın bir yer seçilmeli.", alt: "Kapalı spor salonunu hazırla" }, {
    id: "yol", who: "Zabıta", title: i.roads.length ? "Kapalı yolları duyur, trafiği açık yola yönlendirmek için kolluğa destek öner" : "Ana yolu açık tut, trafiği yönlendirmek için kolluğa destek öner",
    why: kmBearing(p, OLUDENIZ).km <= 8 ? "Bu bölgenin ulaşımı tek ana yola bağlı (Muğla İRAP, 2021). Yol tıkanırsa ne ekip girebilir ne insanlar çıkabilir."
      : "Yol tıkanırsa ne ekip girebilir ne insanlar çıkabilir.", alt: "Yol kenarı park araçlarını çektir" });
  return t;
}

export interface LayerInfo { key: FacilityKey; label: string; letter: string; note?: string }
export const FACILITIES: LayerInfo[] = [
  { key: "hospital", label: "Hastane ve sağlık ocağı", letter: "H" },
  { key: "school", label: "Okul", letter: "O" },
  { key: "fire_station", label: "İtfaiye", letter: "İ", note: "eksik" },
  { key: "pond", label: "Göl, gölet, baraj", letter: "S" },
  { key: "water_tank", label: "Su deposu", letter: "D", note: "eksik" },
];
export const missing = (i: MapInfo): string[] => [
  `Hidrant: Muğla genelinde ${i.facilities.hydrant.length} kayıt. Asıl liste Büyükşehir İtfaiyesi'nde.`,
  `İtfaiye istasyonu: ${i.facilities.fire_station.length} kayıt, Fethiye'de hiç yok. Belediyeden istenecek.`,
  "Toplanma yerleri: güvenilir liste yok.",
  `Mahalle sınırı: ${i.boundaries.length} mahallede var, diğerleri yalnız adıyla görünür.`,
  "İkinci konut, günübirlikçi ve kayıtsız kiralık ev: açık veri yok, kişi sayılarına dahil değil.",
  "Rüzgâr ölçümü: yok. Gösterilen rüzgâr hava tahmini ya da elle girilen değerdir.",
  "Kapalı yollar: yalnız elle işaretlenenler görünür.",
];
