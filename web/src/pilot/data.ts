// Pilot ekranın verisi: harita bilgisi (scripts/build_pilot_map.py) ve olay kayıtları (/api/incidents).
export type LonLat = [number, number];
export type FacilityKey = "hospital" | "school" | "fire_station" | "hydrant" | "water_tank" | "pond";
/** [ad, tür, boylam, enlem, ilçe, yaklaşık nüfus] */
export type Place = [string, string, number, number, string | null, number | null];
interface Area { name: string; rings: LonLat[][] }
export interface MapInfo {
  osm_date: string; landcover_date: string; province: LonLat[][]; districts: Area[]; boundaries: Area[];
  places: Place[]; facilities: Record<FacilityKey, [string | null, number, number][]>;
}
export interface Wind { from_deg: number; kmh: number; source: "manual" }
export interface PlanItem { id: string; title: string; who: string; state: "ok" | "off"; edited: boolean }
export interface LogEntry { at: string; role: string; identity_verified: boolean; kind: "open" | "wind" | "plan" | "close"; wind?: Wind | null; items?: PlanItem[] }
export interface Incident {
  id: number; mode: "drill"; lon: number; lat: number; started_at: string; created_at: string;
  wind: Wind | null; plan: LogEntry | null; closed: boolean; log: LogEntry[];
}

async function call<T>(url: string, body?: object): Promise<T> {
  const r = await fetch(url, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
export const loadInfo = () => call<MapInfo>("/pilot/harita.json");
export const api = {
  list: () => call<Incident[]>("/api/incidents"),
  open: (b: { mode: "drill"; lon: number; lat: number; started_at: string; wind: Omit<Wind, "source"> | null }) => call<Incident>("/api/incidents", b),
  add: (id: number, b: { kind: "wind"; wind: Omit<Wind, "source"> | null } | { kind: "plan"; items: PlanItem[] } | { kind: "close" }) => call<Incident>(`/api/incidents/${id}/log`, b),
};

const nf = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
export const num = (v: number) => nf.format(v);
/** Nüfus tahmini yuvarlanır (yanlış kesinlik vermesin); veri yoksa öyle yazılır. */
export const people = (v: number | null) => v == null ? "nüfus verisi yok" : `yaklaşık ${nf.format(v >= 1000 ? Math.round(v / 100) * 100 : Math.round(v / 10) * 10)} kişi`;
const TZ = { timeZone: "Europe/Istanbul" } as const;
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", ...TZ });
export const dayClock = (iso: string) => new Date(iso).toLocaleString("tr-TR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", ...TZ });

export const DIRS = ["kuzey", "kuzeydoğu", "doğu", "güneydoğu", "güney", "güneybatı", "batı", "kuzeybatı"];
const LOCAL = ["yıldız", "poyraz", "gündoğusu", "keşişleme", "kıble", "lodos", "günbatısı", "karayel"];
const forms = (n: string, d: string, i: string) => DIRS.map((x) => x + (x.endsWith("ey") ? n : x.endsWith("ğu") ? d : i));
const FROM = forms("den", "dan", "dan"), TO = forms("e", "ya", "ya"), IN = forms("inde", "sunda", "sında");
const sector = (deg: number) => Math.round((((deg % 360) + 360) % 360) / 45) % 8;
export const dirIn = (deg: number) => IN[sector(deg)];
export const windFrom = (w: Wind) => `${FROM[sector(w.from_deg)]} (${LOCAL[sector(w.from_deg)]})`;
export const windTo = (w: Wind) => TO[sector(w.from_deg + 180)];
export const WIND_OPTIONS = DIRS.map((_, i) => ({ deg: i * 45, label: `${FROM[i]} (${LOCAL[i]})` }));

export function kmBearing(a: LonLat, b: LonLat): { km: number; deg: number } {
  const dx = (b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180), dy = b[1] - a[1];
  return { km: Math.hypot(dx, dy) * 111.32, deg: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 };
}
export function inside(rings: LonLat[][], [x, y]: LonLat): boolean {
  let odd = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) odd = !odd;
  return odd;
}

export interface Near { name: string; district: string | null; pop: number | null; km: number; deg: number; downwind: boolean }
/** Rüzgârın ittiği yön ±45°; rüzgâr bilinmiyorsa hiçbir yer işaretlenmez. */
export const NEAR_KM = 15;
export function nearby(info: MapInfo, p: LonLat, wind: Wind | null): Near[] {
  return info.places
    // mahalleleri ayrı gösterilen ilçe merkezi adı (nüfussuz) listede yinelenmez
    .filter(([, kind, , , , pop]) => pop != null || !(kind === "town" || kind === "city"))
    .map(([name, , x, y, district, pop]) => {
      const d = kmBearing(p, [x, y]);
      return { name, district, pop, ...d, downwind: !!wind && Math.abs(((d.deg - (wind.from_deg + 180) + 900) % 360) - 180) <= 45 };
    }).filter((n) => n.km <= NEAR_KM).sort((a, b) => a.km - b.km);
}
/** Noktanın halk diliyle tarifi: en yakın yerleşim, ilçe, mesafe ve yön. */
export function describe(info: MapInfo, p: LonLat): string {
  let best: { n: Place; km: number; deg: number } | null = null;
  for (const n of info.places) { const d = kmBearing([n[2], n[3]], p); if (!best || d.km < best.km) best = { n, ...d }; }
  if (!best) return "yeri bilinmiyor";
  const [name, , , , district] = best.n, full = district && district !== name ? `${name} (${district})` : name;
  return best.km < 0.3 ? `${full} merkezinde` : `${full} merkezinin ${num(best.km)} km ${dirIn(best.deg)}`;
}

// ---------- önerilen işler: yalnız belediyenin yapabileceği işler ----------
export interface Task { id: string; title: string; why: string; alt: string; who: string }
export const DUTIES = ["Nöbetçi görevli", "Zabıta", "Fen İşleri", "Ulaşım", "Basın", "Muhtar"];
const OLUDENIZ: LonLat = [29.14025, 36.57089];
export function proposeTasks(p: LonLat, wind: Wind | null, near: Near[]): Task[] {
  const [a, b] = near, t: Task[] = [{
    id: "haber", who: "Nöbetçi görevli", title: "112'yi ve orman idaresini ara, yangının yerini doğrulat",
    why: "Orman yangınını orman idaresi yönetir. Haberin onlara ulaştığından emin olmadan başka iş başlamaz.",
    alt: "Hatlar meşgulse kaymakamlık üzerinden ilet" }];
  if (!wind) t.push({
    id: "ruzgar", who: "Nöbetçi görevli", title: "Rüzgârın yönünü ve hızını öğren, ekrana gir",
    why: "Rüzgâr girilmeden hangi yerleşimlerin rüzgâr yönünde kaldığı gösterilemez.", alt: "Muhtardan dumanın gittiği yönü sor" });
  if (a) t.push({
    id: "muhtar", who: "Nöbetçi görevli", title: `${a.name} muhtarını ara, mahalle tankerini hazır tutmasını iste`,
    why: `Yangına en yakın yerleşim ${a.name} (${num(a.km)} km). Muhtarlığa verilmiş tanker varsa sevkinden muhtar sorumlu.`,
    alt: b ? `${b.name} muhtarını ara, tankerini desteğe hazırlat` : "En yakın itfaiye grubundan su desteği iste" }, {
    id: "tahliye", who: "Ulaşım", title: `Kaymakamlığa bilgi ver, ${a.name} için otobüs hazır beklet`,
    why: `${a.name} çevresinde yerleşik nüfus: ${people(a.pop)}. Yazın daha fazla olabilir. Tahliye kararı kaymakamlığındır.`,
    alt: "Yalnız yaşlı, engelli ve araçsız kişiler için küçük araç hazırla" });
  t.push({
    id: "toplanma", who: "Zabıta", title: "Toplanma yerini belirle ve aç",
    why: "Toplanma yeri listesi sistemde yok. Rüzgârın tersinde, yola yakın bir yer seçilmeli.", alt: "Kapalı spor salonunu hazırla" }, {
    id: "yol", who: "Zabıta", title: "Ana yolu açık tut, trafiği yönlendirmek için kolluğa destek öner",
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
  "Yaz nüfusu: henüz yok, gösterilen sayılar yerleşik nüfus tahmini.",
  "Canlı hava verisi: henüz yok, rüzgâr elle girilir.",
];
