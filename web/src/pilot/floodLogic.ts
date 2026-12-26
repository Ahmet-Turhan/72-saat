// Sel ve heyelan mantığı: kontrol sırası ve önerilen görevler. Araziden hesaplanan alçak yer yalnız bilgidir, sırayı değiştirmez (scripts/check_flood.py).
import { nearby, people, rough, type Incident, type LonLat, type MapInfo, type OwnArea, type Report, type Roads } from "./data";
import { distanceTo, inside, kmBearing, touches } from "./geo";
import { RANK, attach, inDistrict, type Check } from "./quakeLogic";
import type { Task } from "./tasks";
import raw from "./sel.json";
import lowRaw from "./alcak.json";
import lowAreas from "./alcak-alan.json";
import { OFFICIAL, areaName, nearestArea, withOfficial } from "./readiness";

/** Kaynaklı geçmiş kayıt: flood = haberde su basan yer, plan = DSİ taşkın alanı, landslide = heyelan kaydı. */
export interface FloodRecord { at: LonLat; kind: "flood" | "plan" | "landslide"; date: string; note: string | null; source: string }
const RECORDS = raw as unknown as FloodRecord[], ORDER = { flood: 0, landslide: 1, plan: 2 };
export const recordsAt = (p: LonLat) => RECORDS.filter((r) => r.at[0] === p[0] && r.at[1] === p[1]).sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.date.localeCompare(a.date));
const month = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("tr-TR", { month: "long" });
export const recordText = (r: FloodRecord) => r.kind === "plan" ? "DSİ 2010 planında taşkın etki alanında" : r.kind === "landslide" ? `${r.note} (${r.date.slice(0, 4)})`
  : r.date ? `${r.date.slice(0, 4)} ${month(r.date)} ayında su bastı` : "Daha önce su bastı (tarihi kayıtta yok)";

/** Dereye yakın alçak yerde oturan kişi (scripts/build_lowland.py). Hesap 0 çıkarsa bir şey söylenmez: "güvenli" demek değildir. */
const bare = (s: string) => s.replace(/\s+Mahalle(si)?$/, "");
const hoods = new WeakMap<MapInfo, Map<string, LonLat[][] | null>>();
/** Yerleşimin kendi mahalle sınırı: adı aynı olan ve yeri içeren sınır. Açık haritada yoksa null. */
export function hoodOf(info: MapInfo, at: LonLat, name: string): LonLat[][] | null {
  const m = hoods.get(info) ?? hoods.set(info, new Map()).get(info)!, k = at.join();
  if (!m.has(k)) m.set(k, info.boundaries.find((b) => bare(b.name) === name && inside(b.rings, at))?.rings ?? null);
  return m.get(k)!;
}
/** Dokunulan yerin mahallesi: sınırın içindeki; kıyıda az dışına düşerse 400 m içindeki sınır; sınır yoksa 2 km içindeki en yakın yerleşim. */
export function hoodAt(info: MapInfo, checks: FloodCheck[], p: LonLat): FloodCheck | null {
  const own = checks.find((c) => { const h = hoodOf(info, c.n.at, c.n.name); return !!h && inside(h, p); });
  if (own) return own;
  const edge = checks.flatMap((x) => (hoodOf(info, x.n.at, x.n.name) ?? []).map((r) => ({ x, km: distanceTo(r, p) }))).sort((a, b) => a.km - b.km)[0];
  if (edge && edge.km <= 0.4) return edge.x;
  const c = checks.filter((x) => !hoodOf(info, x.n.at, x.n.name)).map((x) => ({ x, km: kmBearing(x.n.at, p).km })).sort((a, b) => a.km - b.km)[0];
  return c && c.km <= 2 ? c.x : null;
}
/** Haritada boyanacak su: mahalle sınırları (whole: görevli bütününü seçti; değilse çizilen alan değiyor), çizilen alanlar, sınırı bilinmeyen yerler. */
const covers = (info: MapInfo, c: FloodCheck, r: Report) => { const h = hoodOf(info, c.n.at, c.n.name); return r.id === c.id || (!!r.ring && (inside([r.ring], c.n.at) || (!!h && touches(r.ring, h)))); };
/** Çizilen alanın değdiği yerler; hiçbirine değmiyorsa en yakın yer "yakını" diye yazılır. */
export function wetNames(info: MapInfo, i: Incident, ring: LonLat[], at: LonLat): string[] {
  const r: Report = { id: "taslak", at, place: "-", kind: "flooded", open: true, ring }, hit = floodChecks(info, { ...i, reports: [r] }).filter((c) => c.reports.length), real = hit.filter((c) => covers(info, c, r));
  return real.length ? real.map((c) => c.n.name) : hit.slice(0, 1).map((c) => `${c.n.name} yakını`);
}
export interface Wet { hoods: { rings: LonLat[][]; whole: boolean }[]; areas: LonLat[][]; spots: LonLat[] }
export function wetOf(info: MapInfo, i: Incident, checks: FloodCheck[]): Wet {
  // tek nokta bildirimi bütün mahalleyi boyamaz: yalnız seçilen mahalle ya da çizilen alanın değdiği mahalle
  const wet = checks.filter((c) => c.reports.some((r) => r.kind === "flooded" && covers(info, c, r)));
  return { hoods: wet.flatMap((c) => { const h = hoodOf(info, c.n.at, c.n.name); return h ? [{ rings: h, whole: c.reports.some((r) => r.id === c.id && r.kind === "flooded") }] : []; }), areas: i.reports.flatMap((r) => (r.ring ? [r.ring] : [])),
    spots: wet.filter((c) => !hoodOf(info, c.n.at, c.n.name)).map((c) => c.n.at) };
}
const LOW = lowRaw as Record<string, number>;
export const lowText = (c: FloodCheck) => (c.low >= 100 ? `Dereye yakın alçak yerde yaklaşık ${rough(c.low)} kişi (tahmin)` : null);

export interface FloodCheck extends Check { records: FloodRecord[]; low: number }
/** İldeki yerleşimler: önce bildirim gelen, sonra ulaşılamayan, sonra kaydı olan (en yeni önce), sonra kalabalık olan. */
export function floodChecks(info: MapInfo, i: Incident): FloodCheck[] {
  const near = nearby(info, i, null, Infinity), of = attach(near, i.reports, (n) => hoodOf(info, n.at, n.name)), size = (c: FloodCheck) => (c.n.pop ?? 0) + (c.n.guests?.[1] ?? 0);
  return near.map((n) => ({ n, band: 0, ...of(n), records: recordsAt(n.at), low: LOW[n.at.join()] ?? 0 }))
    .sort((a, b) => RANK[a.state] - RANK[b.state] || (a.records[0] ? ORDER[a.records[0].kind] : 3) - (b.records[0] ? ORDER[b.records[0].kind] : 3)
      || (a.records[0]?.kind === "flood" ? b.records[0].date.localeCompare(a.records[0].date) : 0) || size(b) - size(a));
}
/** İlçe merkezi: yağış tahmini ve olay noktası buradan alınır. */
export function centreOf(info: MapInfo, district: string): LonLat {
  const p = info.places.filter((x) => x[4] === district), c = p.find((x) => x[0] === district) ?? [...p].sort((a, b) => (b[5] ?? 0) - (a[5] ?? 0))[0];
  return [c[2], c[3]];
}
const LOW_AREAS = new Set((lowAreas as number[]).map((k) => OFFICIAL[k]));
/** Selde önerilebilecek alanlar: dere yanında alçakta ya da alçak kıyıda kalmayan ve su bastığı bildirilen yerde olmayan. */
export function dryAreas(info: MapInfo, i: Incident, all: FloodCheck[], own: OwnArea[]) {
  const wet = i.reports.filter((r) => r.kind === "flooded"), hoods = all.filter((c) => c.reports.some((r) => r.kind === "flooded")).map((c) => hoodOf(info, c.n.at, c.n.name));
  return withOfficial(own).filter((a) => { const p: LonLat = [a.lon, a.lat]; return !LOW_AREAS.has(a) && a.coast !== "low" && inDistrict(info, i.district, p) && !wet.some((r) => r.ring && inside([r.ring], p)) && !hoods.some((h) => h && inside(h, p)); });
}
const list = (n: string[]) => `${n.slice(0, 3).join(", ")}${n.length > 3 ? ` ve ${n.length - 3} yer daha` : ""}`;
export function proposeFloodTasks(info: MapInfo, i: Incident, all: FloodCheck[], roads: Roads | null, areas: OwnArea[]): Task[] {
  const checks = all.filter((c) => c.n.district === i.district), where = (k: Report["kind"]) => all.filter((c) => c.reports.some((r) => r.kind === k)).map((c) => c.n.name);
  const stuck = where("trapped"), wet = where("flooded"), slid = where("landslide"), lost = checks.filter((c) => c.state === "unreached").map((c) => c.n.name);
  const next = checks.filter((c) => c.state === "none").slice(0, 3), dry = dryAreas(info, i, all, areas);
  const lowest = checks.filter((c) => c.low >= 100 && c.state !== "ok").sort((a, b) => b.low - a.low).slice(0, 3).map((c) => c.n.name);
  // en çok kişinin etkilendiği yerlere en yakın kuru alanlar
  const need = [...checks.filter((c) => c.reports.some((r) => r.kind === "flooded")), ...checks.filter((c) => c.state !== "ok").sort((a, b) => b.low - a.low)].slice(0, 3);
  const open = [...new Set(need.map((c) => nearestArea(dry, c.n.at)).filter((x) => !!x).map((x) => areaName(x.a)))];
  const t: Task[] = [];
  if (stuck.length) t.push({
    id: "kurtarma", who: "Nöbetçi görevli", units: ["ambulance", "engine", "afad", "boat"], title: `112'ye bildir, mahsur kalan var: ${list(stuck)}`,
    why: "Suda kurtarmayı eğitimli ekip yapar. Belediye personeli ve vatandaş akan suya girmemelidir." });
  t.push({
    id: "haber", who: "Nöbetçi görevli", title: "Kaymakamlığı ve 112'yi ara, belediye afet masasının açıldığını bildir",
    why: "Afette ilçede eşgüdümü kaymakam sağlar. Tahliye kararı da kaymakamlığındır." }, {
    id: "uyari", who: "Nöbetçi görevli", title: "Meteoroloji'nin son uyarısına bak, bitiş saatini ekiplere bildir",
    why: "Ekrandaki yağış bir model tahminidir. Karar için Meteoroloji'nin uyarısı esas alınır (mgm.gov.tr)." }, {
    id: "sukenari", who: "Zabıta", units: ["patrol", "traffic"], title: "Su altındaki yolları, dere geçişlerini ve alt geçitleri trafiğe kapattır",
    why: "Akan su araç sürükler. Kapanan yolu ekranda işaretleyin: hangi yerleşimlerin yolsuz kaldığı hesaplanır.", alt: "Trafik ekibi gelene kadar yolun iki ucuna zabıta ve bariyer koy" });
  if (wet.length) t.push({
    id: "subasan", who: "Fen İşleri", units: ["pump", "muski", "engine"], title: `Su boşaltma ekibi gönder, MUSKİ ve itfaiyeden destek iste: ${list(wet)}`,
    why: "Ekranda işaretlenen bildirimlere göre. Elektriği kesilmeyen su basmış bodruma girilmez." });
  if (slid.length) t.push({
    id: "heyelan", who: "Fen İşleri", units: ["loader", "traffic"], title: `Heyelan bildirilen yeri iki yönden kapat: ${list(slid)}`,
    why: "Yağış sürerken yamaç yeniden kayabilir. Yol, yamaç kontrol edilmeden temizlenmez. Evleri tehdit ediyorsa kaymakamlığa bildirilir." });
  if (roads?.cut.length) t.push({
    id: "mahsur", who: "Nöbetçi görevli", title: `Kaymakamlığa ve 112'ye bildir, araç yolu kalmayan yerler: ${list(roads.cut.map((e) => e.name))}`,
    why: "İşaretlenen kapalı yollara göre buralara araç giremez." });
  if (lost.length) t.push({
    id: "ulasilamayan", who: "Zabıta", units: ["patrol", "heads"], title: `Telefonla ulaşılamayan yerlere ekip gönder: ${list(lost)}`,
    why: "Hat ya da yol kesilmiş olabilir. Ekip su altındaki yoldan geçmez, geri dönüp bildirir." });
  if (next.length) t.push({
    id: "yoklama", who: "Nöbetçi görevli", title: `Muhtarları sırayla ara, önce ${next.map((c) => c.n.name).join(", ")}`,
    why: `${next.map((c) => `${c.n.name}: ${c.records[0] ? recordText(c.records[0]).toLocaleLowerCase("tr") : people(c.n)}`).join("; ")}. Sıra geçmiş kayda göredir, tahmin değildir.` });
  t.push({
    id: "menfez", who: "Fen İşleri", units: ["loader", "pump", "muski"], title: "Tıkanan menfez, mazgal ve kanalları açtır",
    why: "Aralık 2026 Fethiye selinde ekipler dere, kanal, menfez ve mazgalları açtı (Muğla Valiliği açıklaması)." }, {
    id: "dere", who: "Fen İşleri", units: ["dsi", "loader"], title: "Taşan dere ve kanal için DSİ'den iş makinesi iste",
    why: "Taşkın koruma tesislerini DSİ yapar, büyük iş makinesi onda bulunur. Dere ağzı tıkalıysa bildirin." }, {
    id: "enerji", who: "Nöbetçi görevli", units: ["power"], title: "Su basan yerlerde elektriğin kesilmesini dağıtım şirketinden iste",
    why: "Su basmış binada elektrik çarpabilir. Kesintiyi dağıtım şirketi yapar." }, {
    id: "oncelikli", who: "Sosyal Yardım İşleri", units: ["access", "van"], title: "Tıbbi cihaza bağlı, yaşlı ve engelli kişiler için araç hazırla",
    why: "Elektrik kesilirse tıbbi cihaz durur. Kimin ihtiyacı olduğunu muhtar bilir; ekrana kişi adı yazılmaz." }, {
    id: "tahliye", who: "Nöbetçi görevli", units: ["bus", "van"], title: `Boşaltma kararı çıkarsa diye Büyükşehir'den otobüs iste${open.length ? `, önerilen toplanma yeri: ${list(open)}` : ", yüksekte bir toplanma yeri belirle"}`,
    why: `Kararı kaymakamlık verir. Toplanma yeri dereden uzak ve yüksekte olmalıdır.${open.length ? " Önerilenler araziye göre dere yanında ya da kıyıda alçakta görünmüyor; bu bir tahmindir, yerin kuru olduğunu gidip doğrulayın." : ""}${lowest.length ? ` Araziye göre dereye yakın alçakta en çok kişi: ${lowest.join(", ")} (tahmin).` : ""}` }, {
    id: "duyuru", who: "Basın Yayın", units: ["press", "speaker"], title: "Kaymakamlığın onayladığı uyarıyı halka duyur",
    why: "Bodruma inilmemesi, araçla sudan geçilmemesi ve dereden uzak durulması duyurulur." }, {
    id: "barinma", who: "Sosyal Yardım İşleri", units: ["supply"], title: "Evine dönemeyenler için kapalı bir yer, battaniye ve sıcak yemek hazırla",
    why: "Geçici barınma alanlarının altyapısını belediyeler hazırlar (Afet ve Acil Durum Müdahale Hizmetleri Yönetmeliği, m.15/4)." }, {
    id: "temizlik", who: "Fen İşleri", units: ["loader", "tanker"], title: "Su çekilince çamur temizliği ve ilaçlama yap, içme suyunu MUSKİ'ye sor",
    why: "Sel suyu şebekeye karışmış olabilir." }, {
    id: "zarar", who: "Zabıta", title: "Su basan ev ve iş yerlerinin adres listesini kaymakamlığa ilet",
    why: "Zarar tespitini resmî ekipler yapar, adres listesi işlerini hızlandırır. Listeye kişi adı değil adres yazılır." });
  return t;
}
/** Geçmiş kayıtlar harita katmanı olarak; aynı yerde en önemlisi yazılır. */
export const pastPlaces = () => [...new Map(RECORDS.map((r) => [r.at.join(), r.at])).values()].map((at): [string, number, number] => [recordText(recordsAt(at)[0]), at[0], at[1]]);
