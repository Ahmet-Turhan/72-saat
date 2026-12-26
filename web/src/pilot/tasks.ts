// Önerilen görevler: yalnız belediyenin yapabileceği işler. Söndürme orman idaresinin, tahliye kararı kaymakamlığındır.
import { distText, monthName, num, people, roadName, split, via, waterName, busTrips, type FacilityKey, type Roads, type Incident, type LonLat, type MapInfo, type Near, type OwnArea, type Supply, shapeOf, shortKm, hasDir } from "./data";
import { center, distanceTo, inside, kmBearing, windArea } from "./geo";
import { areaName, withOfficial } from "./readiness";
import type { Owner } from "./units";

export const PHASES = ["İlk 15 dakika", "İlk saat", "Sonrası"];
export interface Task { id: string; title: string; why: string; alt?: string; who: Owner; units?: string[] }
/** Görevin zaman grubu; elle eklenen görev "İlk saat" altında durur. */
const PHASE: Record<string, number> = { haber: 0, mahsur: 0, tekyol: 0, ruzgar: 0, muhtar: 0, itfaiye: 0, hava: 0, bakim: 2, hayvan: 2, lojistik: 2, elektrik: 2,
  artci: 0, buyukluk: 0, yikim: 0, yangin: 0, ulasilamayan: 0, yoklama: 0, kiyi: 0, tsunami: 0, kiyiduyuru: 0, kiyiekip: 0, kiyisaglik: 0, barinma: 2, hasar: 2, kurtarma: 0, uyari: 0, sukenari: 0, subasan: 0, heyelan: 0, temizlik: 2, zarar: 2 };
/** Başlamış bir görevin yeni hâli ayrı satır olur ("muhtar-2"): eskisinin kaydı bozulmaz. */
export const baseId = (id: string) => id.replace(/^([a-z]+)-\d$/, "$1");
export const phaseOf = (id: string) => PHASE[baseId(id)] ?? 1;

const OLUDENIZ: LonLat = [29.14025, 36.57089];
type Spot = { name: string; km: number; approx: boolean };
function closest(info: MapInfo, key: FacilityKey, shape: LonLat[]): Spot | null {
  return info.facilities[key].map(([n, x, y, a]) => ({ name: n ?? "adsız", km: distanceTo(shape, [x, y]), approx: !!a })).sort((a, b) => a.km - b.km)[0] ?? null;
}
/** Rüzgârın ittiği yönde, 5 km içindeki okul ve sağlık yerleri. */
function atRisk(info: MapInfo, i: Incident): string[] {
  if (!hasDir(i.wind)) return [];
  const area = [windArea(shapeOf(i), i.wind.from_deg + 180, 5)];
  return [...info.facilities.hospital, ...info.facilities.school].filter(([n, x, y]) => n && inside(area, [x, y]))
    .sort((a, b) => kmBearing(center(shapeOf(i)), [a[1], a[2]]).km - kmBearing(center(shapeOf(i)), [b[1], b[2]]).km).map(([n]) => n!);
}

const SAFE_KM = 3, WIND_KM = 15, REACH_KM = 15;
/** Yangından en az 3 km uzakta ve rüzgâr yönünde olmayan, yerleşime en yakın toplanma alanı. */
function meeting(i: Incident, from: LonLat, areas: OwnArea[]) {
  const shape = shapeOf(i), ahead = hasDir(i.wind) ? [windArea(shape, i.wind.from_deg + 180, WIND_KM)] : null;
  return withOfficial(areas).map((x) => ({ x, at: [x.lon, x.lat] as LonLat })).filter(({ at }) => distanceTo(shape, at) >= SAFE_KM && !(ahead && inside(ahead, at)))
    .map(({ x, at }) => ({ name: areaName(x), own: x.own != null, km: kmBearing(from, at).km })).filter((s) => s.km <= REACH_KM).sort((p, q) => p.km - q.km)[0] ?? null;
}

const list = (n: string[]) => `${n.slice(0, 3).join(", ")}${n.length > 3 ? ` ve ${n.length - 3} yer daha` : ""}`;
export function proposeTasks(info: MapInfo, i: Incident, near: Near[], roads: Roads | null, supply: Supply | null, areas: OwnArea[]): Task[] {
  const shape = shapeOf(i), front = near.filter((n) => n.downwind), a = front[0] ?? near[0], b = front[1] ?? near.find((n) => n !== a);
  const stuck = !!a && !!roads?.cut.some((e) => e.at[0] === a.at[0] && e.at[1] === a.at[1]);   // araç giremeyen yere otobüs önerilmez
  const way = a && supply?.ways.find((w) => w.at[0] === a.at[0] && w.at[1] === a.at[1] && w.km != null), trips = a && busTrips(a), engine = supply?.stations[0], water = supply?.water[0];
  const station = closest(info, "fire_station", shape), pond = closest(info, "pond", shape), risk = atRisk(info, i), safe = a && meeting(i, a.at, areas);
  const t: Task[] = [{
    id: "haber", who: "Nöbetçi görevli", title: "112'yi ve orman idaresini ara, yangının yerini doğrulat",
    why: "Orman yangınını orman idaresi yönetir. Haberin onlara ulaştığından emin olmadan başka iş başlamaz.", alt: "Hatlar meşgulse kaymakamlık üzerinden ilet" }];
  if (!i.wind) t.push({
    id: "ruzgar", who: "Nöbetçi görevli", title: "Rüzgârın yönünü ve hızını öğren, ekrana gir",
    why: "Rüzgâr girilmeden hangi yerleşimlerin rüzgâr yönünde kaldığı gösterilemez.", alt: "Muhtardan dumanın gittiği yönü sor" });
  if (roads?.cut.length) t.push({
    id: "mahsur", who: "Nöbetçi görevli", title: `Kaymakamlığa ve 112'ye bildir, araç yolu kalmayan yerler: ${list(roads.cut.map((e) => e.name))}`,
    why: `İşaretlenen kapalı yollara ve çizilen sınıra göre buralara araç giremez. ${roads.cut.some((e) => e.track) ? "Haritada toprak yol görünüyor; geçişe uygun olup olmadığı doğrulanmalı." : "Haritada başka yol görünmüyor."}`, alt: "Fen İşleri'nden kapalı yolu açmasını iste" });
  const calls = (k: "trapped" | "smoke" | "fire") => [...new Set(i.reports.filter((r) => r.kind === k).map((r) => r.place))], caught = calls("trapped");
  if (caught.length) t.push({
    id: "kurtarma", who: "Nöbetçi görevli", units: ["engine", "ambulance"], title: `112'ye ve orman idaresine bildir, çıkamayan kişi var: ${list(caught)}`,
    why: "Mahalleden gelen bildirime göre. Yangına ancak eğitimli ekip girer." });
  if (roads?.risk.length) t.push({
    id: "tekyol", who: "Zabıta", units: ["patrol"], title: `Tek çıkış yolunu açık tut: ${list(roads.risk.map((e) => (e.road?.name ? `${e.name} (${roadName(e)})` : e.name)))}`,
    why: "Bu yerlerin tek araç yolu rüzgârın yangını ittiği yönden geçiyor. Yol kapanırsa ne ekip girebilir ne insanlar çıkabilir; hazırlık yol açıkken yapılmalı." });
  if (a) t.push({
    id: "muhtar", who: "Nöbetçi görevli", title: `${a.name}${b ? ` ve ${b.name}` : ""} muhtarını ara, mahalle tankerini hazır tutmasını iste`,
    why: `${a.name}: ${distText(a)}${a.downwind ? ", rüzgâr yönünde" : ""}. Muhtarlığa verilmiş tanker varsa sevkinden muhtar sorumlu.` });
  t.push({
    id: "itfaiye", who: "Nöbetçi görevli", units: ["engine"], title: `Büyükşehir İtfaiyesi'nden ${a ? `${a.name} evlerini koruyacak` : "destek için"} araç iste`,
    why: `İtfaiye Büyükşehir'e bağlı, evlerin çevresini korur. ${engine ? `En yakın istasyon: ${engine.name}, açık yoldan ${shortKm(engine.km)}${engine.approx ? " (yeri yaklaşık)" : ""}.` : station ? `En yakın kayıt: ${station.name}, kuş uçuşu ${shortKm(station.km)}${station.approx ? " (yeri yaklaşık)" : ""}.` : ""}` }, {
    id: "hava", who: "Nöbetçi görevli", units: ["heli", "plane", "drone"], title: "Orman idaresine hava desteği gerekip gerekmediğini sor, yanıtı kaydet",
    why: `Uçak ve helikopteri orman idaresi görevlendirir; belediye ister ve takip eder. ${pond ? `En yakın göl veya gölet kaydı ${shortKm(pond.km)} uzakta${pond.name === "adsız" ? "" : ` (${pond.name})`}; su almaya uygun mu, orman idaresi bilir.` : ""}` });
  if (a) t.push({
    id: "tahliye", who: "Nöbetçi görevli", units: ["bus", "van"], title: stuck ? `Kaymakamlığa ${a.name} için deniz veya hava yoluyla taşıma gerekebileceğini bildir, Büyükşehir'den istenen otobüsler yol açılana kadar beklesin` : `Kaymakamlığa bilgi ver, ${a.name} için Büyükşehir'den otobüs iste`,
    why: `${stuck ? "Haritaya göre araç yolu kapalı. " : ""}${a.name} çevresinde bir gecede ${people(a)}${a.guests ? ` (${monthName(i.started_at)} ayı; ${split(a)})` : ""}. ${trips ? `Herkes otobüsle taşınırsa en çok ${num(trips)} sefer (45 kişilik). ` : ""}${way ? `Haritaya göre çıkış ${way.to} yönüne, ${shortKm(way.km!)}${via(way.roads)}. ` : ""}Tahliye kararı kaymakamlığındır.` }, {
    id: "oncelikli", who: "Sosyal Yardım İşleri", units: ["access", "ambulance"], title: `${a.name} için yaşlı, engelli ve hastaların taşınmasını hazırla`,
    why: "Kendi başına çıkamayacak kişiler en uzun süreyi ister. Kimlerin yardıma ihtiyacı olduğunu muhtar bilir; ekrana kişi adı yazılmaz." });
  if (risk.length) t.push({
    id: "kurum", who: "Nöbetçi görevli", title: `Rüzgâr yönündeki okul ve sağlık yerlerine haber ver: ${risk.slice(0, 3).join(", ")}${risk.length > 3 ? ` ve ${risk.length - 3} yer daha` : ""}`,
    why: "Haritada kayıtlı, rüzgârın ittiği yönde ve 5 km içinde olanlar. Kayıtlar eksik olabilir." });
  t.push({
    id: "toplanma", who: "Zabıta", units: ["patrol"], title: safe ? `Toplanma yerini aç, önerilen: ${safe.name}` : "Toplanma yerini belirle ve aç",
    why: (safe ? `${safe.own ? "Eklediğiniz" : "Kaymakamlığın deprem için ayırdığı"} alanlardan, yangına ${SAFE_KM} km'den uzak${hasDir(i.wind) ? ", rüzgâr yönünde olmayan" : ""} ve ${a.name} yerine en yakın olanı (kuş uçuşu ${shortKm(safe.km)}). Yolunun yangından geçmediğini ve yangında kullanılabileceğini kaymakamlıkla doğrulayın.` : "Uygun kayıtlı alan bulunamadı. Rüzgârın itmediği tarafta, yola yakın bir yer seçilmeli.") + (way ? ` Haritaya göre bu tarafa en yakın büyük yerleşim ${way.to}.` : ""), alt: "Kapalı spor salonunu hazırla" }, {
    id: "yol", who: "Zabıta", units: ["patrol", "traffic"], title: i.roads.length ? "Kapalı yolları duyur, trafiği açık yola yönlendirmek için kolluğa destek öner" : "Ana yolu açık tut, trafiği yönlendirmek için kolluğa destek öner",
    why: kmBearing([i.lon, i.lat], OLUDENIZ).km <= 8 ? "Bu bölgenin ulaşımı tek ana yola bağlı (Muğla İRAP, 2021). Yol tıkanırsa ne ekip girebilir ne insanlar çıkabilir."
      : "Yol tıkanırsa ne ekip girebilir ne insanlar çıkabilir.", alt: "Yol kenarı park araçlarını çektir" }, {
    id: "su", who: "Temizlik İşleri", units: ["tanker"], title: `Su tankerlerini doldur${a ? `, ${a.name} girişinde beklet` : ""}`,
    why: "Tankerin yangına nerede gireceğini orman idaresi söyler; dolu ve yakında beklemesi zaman kazandırır." + (water ? ` Haritadaki en yakın su: ${waterName(info, water)}, yoldan ${shortKm(water.km)}. Su alınıp alınamayacağı doğrulanmalı.` : "") }, {
    id: "duyuru", who: "Basın Yayın", units: ["press", "speaker"], title: "Kaymakamlığın onayladığı bilgiyi halka duyur",
    why: "Doğrulanmamış bilgi paniğe ve yol tıkanmasına yol açar. Duyuru metni önce kaymakamlığa onaylatılır." }, {
    id: "hayvan", who: "Veteriner İşleri", units: ["animal"], title: "Hayvanların taşınacağı yeri ve aracı hazırla",
    why: "Hayvanı olan kişi onu bırakıp çıkmak istemeyebilir." }, {
    id: "lojistik", who: "Sosyal Yardım İşleri", units: ["supply", "fuel"], title: "Ekiplere ve toplanma yerine su, yemek ve yakıt gönder",
    why: "Söndürme saatler, bazen günler sürer." });
  return t;
}
