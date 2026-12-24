// Pilot ekranın verisi: scripts/build_pilot_map.py çıktıları. Örnek yangın gerçek zamanlı hesap değildir.
export type LonLat = [number, number];
export type FacilityKey = "hospital" | "school" | "fire_station" | "hydrant" | "water_tank" | "pond";
export interface MapInfo {
  bbox: [number, number, number, number]; osm_date: string; landcover_date: string;
  places: [string, string, number, number, boolean][];
  facilities: Record<FacilityKey, [string | null, number, number][]>;
  boundaries: { name: string; rings: LonLat[][] }[];
}
export interface FirePlace { name: string; population: number; buildings: number; first: number | null; mid: number | null; late: number | null; distance_km: number; bearing: number }
export interface FireStep { h: number; mid: LonLat[][]; outer: LonLat[][]; ha: [number, number] }
export interface ExampleFire { ignition: LonLat; wind: { to_deg: number; kmh: number }; steps: FireStep[]; places: FirePlace[] }

const get = async <T,>(f: string): Promise<T> => {
  const r = await fetch(`/pilot/${f}`);
  if (!r.ok) throw new Error(`${f}: ${r.status}`);
  return r.json();
};
export const loadPilot = async () => {
  const [info, fire] = await Promise.all([get<MapInfo>("harita.json"), get<ExampleFire>("ornek.json")]);
  return { info, fire };
};

/** Gösterim düzeyi: motor sınavının sonucuna göre saat aralığı, yalnız önce/sonra sırası ya da yalnız rüzgâr yönü ve mesafe. */
export type TimeMode = "range" | "order" | "distance";
export const TIME_MODE: TimeMode = "distance";

const nf = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
export const num = (v: number) => nf.format(v);
/** Nüfus tahmini yuvarlanır: 1.256 yerine "yaklaşık 1.300" (yanlış kesinlik vermesin). */
export const people = (v: number) => nf.format(v >= 1000 ? Math.round(v / 100) * 100 : Math.round(v / 10) * 10);

const DIRS = ["kuzey", "kuzeydoğu", "doğu", "güneydoğu", "güney", "güneybatı", "batı", "kuzeybatı"];
export const dirName = (deg: number) => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
export const DIR_FROM: Record<string, string> = {
  kuzey: "kuzeyden", kuzeydoğu: "kuzeydoğudan", doğu: "doğudan", güneydoğu: "güneydoğudan",
  güney: "güneyden", güneybatı: "güneybatıdan", batı: "batıdan", kuzeybatı: "kuzeybatıdan",
};

export function kmBearing(a: LonLat, b: LonLat): { km: number; deg: number } {
  const dx = (b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180), dy = b[1] - a[1];
  return { km: Math.hypot(dx, dy) * 111.32, deg: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 };
}
/** Noktanın halk diliyle tarifi: en yakın yerleşim, mesafe ve yön. */
export function describe(info: MapInfo, p: LonLat) {
  let best = { name: "", km: Infinity, deg: 0 };
  for (const [name, , x, y] of info.places) {
    const d = kmBearing([x, y], p);
    if (d.km < best.km) best = { name, ...d };
  }
  return { name: best.name, km: best.km, dir: dirName(best.deg) };
}
/** Ekrandaki sıra: mesafe gösteriminde en yakından uzağa, diğerlerinde hesaplanan varışa göre. */
export const placeList = (f: ExampleFire) => TIME_MODE === "distance"
  ? [...f.places].sort((a, b) => a.distance_km - b.distance_km) : f.places.filter((p) => p.first != null);
/** Yer, rüzgârın yangını ittiği yönde mi (±45°)? */
export const downwind = (f: ExampleFire, p: FirePlace) => Math.abs(((p.bearing - f.wind.to_deg + 540) % 360) - 180) <= 45;
export const DIR_TO: Record<string, string> = {
  kuzey: "kuzeye", kuzeydoğu: "kuzeydoğuya", doğu: "doğuya", güneydoğu: "güneydoğuya",
  güney: "güneye", güneybatı: "güneybatıya", batı: "batıya", kuzeybatı: "kuzeybatıya",
};
/** Saat aralığı; geç sınır bilinmiyorsa "en erken". */
export const hourRange = (p: FirePlace) => p.first == null ? "24 saatte ulaşmıyor" : p.late == null ? `en erken ${num(Math.max(1, Math.round(p.first)))} saat` : `${num(Math.max(0.5, Math.round(p.first * 2) / 2))}–${num(Math.ceil(p.late))} saat`;

// ---------- önerilen işler: yalnız belediyenin yapabileceği işler (docs: yetki sınırı) ----------
export interface Task { id: string; title: string; why: string; alt: string; who: string }
export const DUTIES = ["Nöbetçi görevli", "Zabıta", "Fen İşleri", "Ulaşım", "Basın", "Muhtar"];
export function proposeTasks(f: ExampleFire): Task[] {
  const [a, b] = placeList(f);
  return [
    { id: "haber", who: "Nöbetçi görevli", title: "112'yi ve orman idaresini ara, yangının yerini doğrulat",
      why: "Orman yangınını orman idaresi yönetir. Haberin onlara ulaştığından emin olmadan başka iş başlamaz.",
      alt: "Hatlar meşgulse kaymakamlık üzerinden ilet" },
    { id: "muhtar", who: "Nöbetçi görevli", title: `${a.name} muhtarını ara, mahalle tankerini hazır tutmasını iste`,
      why: `Yangına en yakın yerleşim ${a.name} (${num(a.distance_km)} km). Muhtarlığa verilmiş tanker varsa sevkinden muhtar sorumlu.`,
      alt: `${b?.name ?? "Komşu mahalle"} muhtarını da ara, tankerini desteğe hazırlat` },
    { id: "tahliye", who: "Ulaşım", title: `Kaymakamlığa bilgi ver, ${a.name} için otobüs hazır beklet`,
      why: `${a.name} çevresinde yaklaşık ${people(a.population)} yerleşik kişi var; yazın daha fazla. Bölgenin ulaşımı tek ana yola bağlı. Tahliye kararı kaymakamlığındır.`,
      alt: "Yalnız yaşlı, engelli ve araçsız kişiler için küçük araç hazırla" },
    { id: "toplanma", who: "Zabıta", title: "Toplanma yerini belirle ve aç",
      why: "Bu bölgenin toplanma yeri listesi sistemde yok. Rüzgârın tersinde, yola yakın bir yer seçilmeli.",
      alt: "Kapalı spor salonunu hazırla" },
    { id: "yol", who: "Zabıta", title: "Ana yolu açık tut, trafiği yönlendirmek için kolluğa destek öner",
      why: "Tek ana yol tıkanırsa ne ekip girebilir ne de insanlar çıkabilir.",
      alt: "Yol kenarı park araçlarını çektir" },
  ];
}

export interface LayerInfo { key: FacilityKey; label: string; letter: string; note?: string }
export const FACILITIES: LayerInfo[] = [
  { key: "hospital", label: "Hastane ve sağlık ocağı", letter: "H" },
  { key: "school", label: "Okul", letter: "O" },
  { key: "pond", label: "Göl, gölet, baraj", letter: "S" },
  { key: "water_tank", label: "Su deposu", letter: "D", note: "eksik olabilir" },
];
export const missing = (i: MapInfo): string[] => [
  `Hidrant: ${i.facilities.hydrant.length} kayıt. Asıl liste Büyükşehir İtfaiyesi'nde.`,
  `İtfaiye istasyonu: ${i.facilities.fire_station.length || "hiç"} kayıt. Belediyeden istenecek.`,
  "Toplanma yerleri: güvenilir liste yok.",
  `Mahalle sınırı: ${i.boundaries.length} mahallede var, diğerleri yalnız adıyla görünür.`,
  "Yaz nüfusu: henüz yok, gösterilen sayılar yerleşik nüfus tahmini.",
];
