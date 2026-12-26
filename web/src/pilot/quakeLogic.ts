// Deprem mantığı: yerleşimlerin kontrol sırası ve önerilen görevler. Sarsıntı aralık olarak tahmin edilir; yıkım sayısı tahmin edilmez.
import { describe, monthOf, nearby, num, people, type Incident, type LonLat, type MapInfo, type Near, type OwnArea, type Quake, type Report, type ReportKind, type Roads } from "./data";
import { away, inside, kmBearing, touches } from "./geo";
import type { Task } from "./tasks";
import { isLowSite, shoreOf } from "./coast";
import { OFFICIAL, areaName, isListed, nearestArea, withOfficial } from "./readiness";

/** Odak uzaklığı bu kattan az farklıysa hangi yerin daha çok sarsıldığı söylenemez (scripts/check_shaking.py). */
export const STEP = 1.5;
const NO_DEPTH = 10;   // derinlik bilinmiyorsa kabul, km
export const BANDS = ["Merkeze en yakın kuşak", "İkinci kuşak", "Üçüncü kuşak", "Daha uzak"];
export const KIND: Record<ReportKind, string> = { collapse: "Yıkık bina", fire: "Yangın", smoke: "Yoğun duman", flooded: "Su baskını", landslide: "Heyelan", trapped: "Mahsur kalan", unreached: "Ulaşılamadı", ok: "Sorun yok" };
export const RANK: Record<ReportKind | "none", number> = { trapped: 0, collapse: 1, fire: 1, smoke: 1, flooded: 1, landslide: 1, unreached: 2, none: 3, ok: 4 };

export interface Check { n: Near; band: number; coast?: number; id: string; state: ReportKind | "none"; reports: Report[] }
const depthOf = (q: Quake) => q.depth_km ?? NO_DEPTH;
/** Bildirimin sayılan ve sorulan ayrıntıları. */
export const factsOf = (r: Pick<Report, "kind" | "count" | "people">) => [r.count && (r.kind === "trapped" ? `${r.count} kişi` : r.kind === "collapse" ? `${r.count} bina` : `${r.count} yer`), r.people && { yes: "içeride insan var", no: "içeride kimse yok", unknown: "içeride insan olup olmadığı bilinmiyor" }[r.people]].filter(Boolean).join(", ");
export const placeId = ([x, y]: LonLat) => `p-${Math.round(x * 1e5)}-${Math.round(y * 1e5)}`;

const SHAKE = ["hissedilmez", "çok hafif", "zayıf", "hafif", "orta", "kuvvetli", "çok kuvvetli", "şiddetli", "çok şiddetli", "aşırı"], ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
/** Allen, Wald ve Worden (2012), odak uzaklığıyla. Zemin etkisi yoktur; sınavı scripts/check_shaking.py yapar. */
export function intensity(q: Quake, km: number): number {
  const r = Math.hypot(km, depthOf(q)), rm = -0.209 + 2.042 * Math.exp(q.mag - 5);
  return 2.085 + 1.428 * q.mag - 1.402 * Math.log(Math.hypot(r, rm)) + (r > 50 ? 0.078 * Math.log(r / 50) : 0);
}
/** Ekrandaki aralık: kuvvetli sarsıntıda ±2, zayıfta ±1,5 derece. 38 depremde bildirimlerin %97'si, kuvvetli sarsıntıda %94'ü bu aralıkta. */
export function shakeRange(q: Quake, km: number): [number, number] {
  const v = intensity(q, km), half = v >= 5 ? 2 : 1.5, deg = (x: number) => Math.min(10, Math.max(1, Math.round(x)));
  return [deg(v - half), deg(v + half)];
}
export const shakeText = ([a, b]: [number, number]) => `${SHAKE[a - 1]} – ${SHAKE[b - 1]} (${ROMAN[a - 1]}–${ROMAN[b - 1]})`;
/** İlçenin merkeze en yakın yerleşimindeki aralık; ekranda bir kez yazılır, satırda yalnız farklıysa yinelenir. */
export const topShake = (q: Quake, checks: Check[]) => shakeText(shakeRange(q, Math.min(...checks.map((c) => c.n.km))));
/** Bildirimleri yerleşimlere dağıtır: haritadaki işaret en yakın yerleşime, çizilen alan değdiği bütün mahallelere yazılır. En ağır bildirim yerin durumudur. */
export function attach(near: Near[], all: Report[], hood: (n: Near) => LonLat[][] | null = () => null) {
  const of = new Map<string, Report[]>(), put = (id: string, r: Report) => of.set(id, [...(of.get(id) ?? []), r]);
  for (const r of all) {
    const { ring } = r, hit = ring ? near.filter((n) => { const h = hood(n); return inside([ring], n.at) || (!!h && touches(ring, h)); }) : [];
    if (hit.length) hit.forEach((n) => put(placeId(n.at), r));
    else if (r.id.startsWith("p-")) put(r.id, r);
    else if (near.length) { const home = near.find((n) => { const h = hood(n); return !!h && inside(h, r.at); }); put(placeId((home ?? near.reduce((a, b) => (kmBearing(b.at, r.at).km < kmBearing(a.at, r.at).km ? b : a))).at), r); }
  }
  return (n: Near): Pick<Check, "id" | "reports" | "state"> => { const id = placeId(n.at), reports = of.get(id) ?? []; return { id, reports, state: reports.map((r) => r.kind).sort((a, b) => RANK[a] - RANK[b])[0] ?? "none" }; };
}
/** İldeki yerleşimler, kontrol sırasıyla: önce bildirim gelen, sonra ulaşılamayan, tsunami uyarısı varsa sonra alçak kıyı (coast: oradaki sırası), sonra yakın kuşak; aynı kuşakta kalabalık olan önce. Merkez bilinmiyorsa kuşak yoktur. */
export function checksOf(info: MapInfo, i: Incident): Check[] {
  const q = i.quake, near = nearby(info, i, null, Infinity), focus = (km: number) => Math.hypot(km, q ? depthOf(q) : 1), base = near.length ? focus(near[0].km) : 1;
  const of = attach(near, i.reports), size = (n: Near) => (n.pop ?? 0) + (n.guests?.[1] ?? 0);
  const shore = i.shore?.state === "warning" ? new Map(shoreOf(info, i.district, info.visitors.months[monthOf(i.started_at)]).map((p, k) => [p.at.join(), k])) : null, last = (c: Check) => c.coast ?? Infinity;
  return near.map((n) => {
    return { n, ...of(n), coast: shore?.get(n.at.join()), band: !q ? 0 : Math.min(BANDS.length - 1, Math.floor(Math.log(focus(n.km) / base) / Math.log(STEP) + 1e-9)) };
  }).sort((a, b) => RANK[a.state] - RANK[b.state] || (last(a) === last(b) ? 0 : last(a) - last(b)) || a.band - b.band || size(b.n) - size(a.n));
}
/** Kuşak sınırlarının haritadaki yarıçapı (km). */
export function bandRings(info: MapInfo, i: Incident): number[] {
  const d = depthOf(i.quake!), base = Math.hypot(nearby(info, i, null, Infinity)[0]?.km ?? 0, d);
  return [1, 2, 3].map((k) => Math.sqrt(Math.max(0, (base * STEP ** k) ** 2 - d * d)));
}
export const magText = (q: Quake) => `M ${q.mag.toLocaleString("tr-TR", { minimumFractionDigits: 1 })}`;
export const depthText = (q: Quake) => (q.depth_km == null ? "derinliği bilinmiyor" : `${num(Math.round(q.depth_km))} km derinde`);
export const quakeWhere = (info: MapInfo, q: Quake) => describe(info, [q.lon, q.lat]);
export const sourceText = (q: Quake) => (q.source === "manual" ? "elle girildi" : q.source === "ISC-GEM" ? "tarihî deprem, ISC-GEM kataloğu" : `${q.source} listesinden`);
/** Büyük depremde kırılan fay onlarca km sürer: merkez uzaklığı tek başına yanıltabilir. */
export const isLong = (q: Quake) => q.mag >= 6.5;
export const ringLine = (q: Quake, km: number): LonLat[] => Array.from({ length: 73 }, (_, k) => away([q.lon, q.lat], k * 5, km));
export const inDistrict = (info: MapInfo, name: string | null, p: LonLat) => { const d = info.districts.find((x) => x.name === name); return !!d && inside(d.rings, p); };

const list = (n: string[]) => `${n.slice(0, 3).join(", ")}${n.length > 3 ? ` ve ${n.length - 3} yer daha` : ""}`;
/** Belediyenin yapabileceği işler. Haritadaki işaret komşu ilçeye düşse de bildirilir; aranacak yerler yalnız masanın ilçesindendir. Arama kurtarma AFAD'ın, tahliye talimatı vali ve kaymakamındır. */
export function proposeQuakeTasks(info: MapInfo, i: Incident, all: Check[], roads: Roads | null, areas: OwnArea[]): Task[] {
  const q = i.quake, checks = all.filter((c) => c.n.district === i.district), by = (s: Check["state"]) => checks.filter((c) => c.state === s).map((c) => c.n.name), lost = by("unreached");
  const burning = [...new Set(all.filter((c) => c.reports.some((r) => r.kind === "fire")).map((c) => c.n.name))];
  const collapsed = [...new Set(all.filter((c) => c.reports.some((r) => r.kind === "collapse")).map((c) => c.n.name))];
  const hospitals = info.facilities.hospital.filter(([n, x, y]) => n && inDistrict(info, i.district, [x, y])).map(([n]) => n!), listed = isListed(i.district);
  // görevli önce en kalabalık üç yere en yakın alanlara gider; her bildirimde değişmesin diye arama sırasına bağlanmaz
  const warned = i.shore?.state === "warning", shore = warned ? shoreOf(info, i.district, info.visitors.months[monthOf(i.started_at)]) : [], wards = info.facilities.hospital.filter(([n, x, y]) => n && isLowSite("hospital", [x, y]) && inDistrict(info, i.district, [x, y])).map(([n]) => n!).sort((a, b) => Number(/devlet/i.test(b)) - Number(/devlet/i.test(a)));
  const next = checks.filter((c) => c.state === "none").slice(0, 3), byShore = next[0]?.coast != null;
  const open = withOfficial(areas).filter((a) => inDistrict(info, i.district, [a.lon, a.lat]) && !(warned && a.coast !== "high")), first = [...new Set([...checks].sort((a, b) => (b.n.pop ?? 0) - (a.n.pop ?? 0)).slice(0, 3).map((c) => nearestArea(open, c.n.at)).filter((x) => !!x).map((x) => areaName(x.a)))];
  const t: Task[] = [{
    id: "haber", who: "Nöbetçi görevli", title: "Kaymakamlığı ve 112'yi ara, belediye afet masasının açıldığını bildir",
    why: "Afette ilçede eşgüdümü kaymakam sağlar. Arama ve kurtarma AFAD'ın işidir; belediye bilgi, araç ve alan sağlar.", alt: "Hat yoksa kaymakamlığa bir görevli gönder" }, {
    id: "artci", who: "Nöbetçi görevli", title: "Bütün ekiplere bildir: hasarlı binaya girilmeyecek",
    why: "Büyük depremin ardından yıkıcı bir deprem daha olabilir. 1957'de Fethiye'de 7,1'lik depremden yaklaşık 7 saat sonra daha büyüğü oldu." }];
  if (warned) t.splice(0, 1, {
    id: "tsunami", who: "Nöbetçi görevli", title: "Kaymakamlığı ve 112'yi hemen ara: tsunami uyarısı var, afet masası açıldı, kıyı boşaltılacak mı?",
    why: `Kararı kaymakam ya da vali verir. ${shore.length ? `Kıyıdaki kalabalık yerler: ${shore.slice(0, 4).map((p) => p.name).join(", ")}. ` : ""}Yakın bir depremde dalga 20 dakika içinde gelebilir.`, alt: "Hat yoksa telsizle ya da en yakın kolluk ekibiyle ilet" }, {
    id: "kiyiduyuru", who: "Zabıta", units: ["speaker"], title: "Alçak kıyıya girmeden hoparlörle duyur: denizden uzaklaş, yürüyerek yükseğe çık",
    why: "Kaymakamlığın kararıyla duyurulur. Camiden ve belediye hoparlöründen de söylenebilir. Yükseğe yetişemeyen, sağlam ve yüksek bir binanın üst katlarına çıkar." }, {
    id: "kiyiekip", who: "Nöbetçi görevli", title: "Bütün ekipleri alçak kıyıdan çek, uyarı resmen kalkana kadar kimseyi gönderme",
    why: "Birden çok dalga gelir ve ilki en büyüğü olmayabilir. Yol denetimi ve toplanma alanı işleri önce yüksek yerlerde yapılır." });
  if (warned && wards.length) t.push({
    id: "kiyisaglik", who: "Nöbetçi görevli", units: ["ambulance"], title: `Alçak kıyıda görünen sağlık yerlerini 112'ye bildir: ${list(wards)}`,
    why: "Araziden tahmine göre alçak kıyıdalar. Hastaların taşınmasına ya da üst kata alınmasına sağlık yöneticileri karar verir." });
  if (!q) t.push({
    id: "buyukluk", who: "Nöbetçi görevli", title: "Depremin büyüklüğünü ve yerini AFAD'dan öğren, ekrana ekle",
    why: "deprem.afad.gov.tr adresinde birkaç dakika içinde yayımlanır. Eklenince sarsıntı tahmini ve merkeze göre arama sırası gelir. Aramalar bunu beklemez.", alt: "İnternet yoksa 112'den ya da AFAD İl Müdürlüğü'nden sor" });
  if (collapsed.length) t.push({
    id: "yikim", who: "Nöbetçi görevli", units: ["afad", "ambulance", "loader", "rescue"], title: `112'ye ve AFAD'a bildir, yıkım bildirilen yerler: ${list(collapsed)}`,
    why: `Ekranda işaretlenen bildirimlere göre. Enkaza iş makinesi yalnız AFAD isterse ve gösterdiği yere sokulur.` });
  const caught = [...new Set(all.filter((c) => c.reports.some((r) => r.kind === "trapped")).map((c) => c.n.name))];
  if (caught.length) t.push({
    id: "kurtarma", who: "Nöbetçi görevli", units: ["afad", "ambulance", "engine", "rescue"], title: `112'ye ve AFAD'a bildir, mahsur kalan var: ${list(caught)}`,
    why: "Kurtarmayı eğitimli ekip yapar. Belediye çevreyi kapatır ve yolu açar." });
  if (burning.length) t.push({
    id: "yangin", who: "Nöbetçi görevli", units: ["engine"], title: `Büyükşehir İtfaiyesi'ne bildir, yangın bildirilen yerler: ${list(burning)}`,
    why: "Şehir içindeki yangını Büyükşehir İtfaiyesi söndürür. Ormana yakınsa orman idaresine de haber verilir." });
  if (roads?.cut.length) t.push({
    id: "mahsur", who: "Nöbetçi görevli", title: `Kaymakamlığa ve 112'ye bildir, araç yolu kalmayan yerler: ${list(roads.cut.map((e) => e.name))}`,
    why: "İşaretlenen kapalı yollara göre buralara araç giremez.", alt: "Fen İşleri'nden kapalı yolu açmasını iste" });
  if (lost.length) t.push({
    id: "ulasilamayan", who: "Zabıta", units: ["patrol", "heads"], title: `Telefonla ulaşılamayan yerlere ekip gönder: ${list(lost)}`,
    why: "Haber alınamaması iyi haber değildir: hat kesilmiş ya da yıkım büyük olabilir." });
  if (next.length) t.push({
    id: "yoklama", who: "Nöbetçi görevli", title: `${byShore ? "Önce kıyıdaki muhtarları ara:" : "Muhtarları sırayla ara, önce"} ${next.map((c) => c.n.name).join(", ")}`,
    why: `${next.map((c) => `${c.n.name}: ${people(c.n)}`).join("; ")}. ${byShore ? "Sıra alçak kıyıdaki kişi sayısına göredir." : `Sıra ${q ? "uzaklığa ve " : ""}kişi sayısına göredir, hasar tahmini değildir.`} Yanıtı Durum bölümüne işaretleyin.` });
  if (!warned && i.shore?.state !== "none" && (!q || q.mag >= 5.5)) t.push({
    id: "kiyi", who: "Nöbetçi görevli", units: ["speaker"], title: "AFAD ve Kandilli'nin tsunami uyarısı var mı bak, varsa ekrana işaretle",
    why: "Denizdeki ya da kıyıya yakın büyük deprem tsunami yapabilir. Uyarı işaretlenince kıyı görevleri gelir. Kıyıda kuvvetli sarsıntı hisseden kişi uyarı beklemeden yüksek yere çıkmalıdır." });
  t.push({
    id: "yol", who: "Fen İşleri", units: ["loader", "patrol"], title: "Ana yolları, köprüleri ve hastane yollarını dolaş, kapalı yeri bildir",
    why: `Kapalı yol ekranda işaretlenince hangi yerleşimlerin yolsuz kaldığı hesaplanır.${roads?.one.length ? ` Tek çıkışı olan yerler: ${list(roads.one.map((e) => e.name))}.` : ""}` }, {
    id: "toplanma", who: "Zabıta", units: ["patrol", "speaker"], title: first.length ? `${warned ? "Yüksekteki toplanma" : "Toplanma"} alanlarına görevli gönder, önce: ${first.join(", ")}` : "Toplanma alanlarına görevli gönder",
    why: `Toplanma alanlarını belediye belirler (Afet ve Acil Durum Müdahale Hizmetleri Yönetmeliği, m.15/5).${listed ? (warned ? " Uyarı sürerken alçak kıyıdaki alanlara kimse yönlendirilmez; haritada × ile görünüyorlar." : ` İlçede ${OFFICIAL.length} resmî alan var; yazılanlar en kalabalık yerlere en yakın olanlar.`) : open.length ? "" : " Ekranda bu ilçe için kayıtlı alan yok: resmî listeden Durum bölümüne ekleyin."}` }, {
    id: "saglik", who: "Nöbetçi görevli", units: ["ambulance"], title: "Hastanelerin çalışıp çalışmadığını 112'den öğren",
    why: hospitals.length ? `Haritada bu ilçede kayıtlı olanlar: ${list(hospitals)}. Kayıtlar eksik olabilir.` : "Haritada bu ilçede adı kayıtlı sağlık kuruluşu yok." }, {
    id: "enerji", who: "Nöbetçi görevli", units: ["power"], title: "Yıkım olan yerlerde elektrik ve gazın kesilmesini dağıtım şirketlerinden iste",
    why: "Kaçak ve kopuk hat yangın çıkarır. Kesintiyi dağıtım şirketi yapar." }, {
    id: "su", who: "Temizlik İşleri", units: ["tanker", "muski"], title: "MUSKİ'den su şebekesinin durumunu öğren, içme suyu tankeri hazırla",
    why: "Şebeke hasar görürse ilk gün içme suyu tankerle verilir." }, {
    id: "oncelikli", who: "Sosyal Yardım İşleri", units: ["access", "van"], title: "Yaşlı, engelli ve hastalar için araç ve görevli hazırla",
    why: "Kimin yardıma ihtiyacı olduğunu muhtar bilir; ekrana kişi adı yazılmaz." }, {
    id: "duyuru", who: "Basın Yayın", units: ["press", "speaker"], title: "Kaymakamlığın onayladığı bilgiyi halka duyur",
    why: "Hasarlı binaya girilmemesi, yolların boş bırakılması ve toplanma alanları duyurulur. Metin önce kaymakamlığa onaylatılır." }, {
    id: "barinma", who: "Sosyal Yardım İşleri", units: ["supply"], title: "Geçici barınma alanını hazırla: su, tuvalet, aydınlatma",
    why: "Geçici barınma alanlarının altyapısını belediyeler hazırlar (aynı yönetmelik, m.15/4). Çadırı AFAD ve Kızılay getirir." }, {
    id: "hasar", who: "Fen İşleri", title: "Hasar tespit ekiplerine araç ve yol gösterecek görevli ayır",
    why: "Hasar tespitini Çevre ve Şehircilik İl Müdürlüğü yapar; belediye binaya \"sağlam\" demez." }, {
    id: "lojistik", who: "Sosyal Yardım İşleri", units: ["supply", "fuel"], title: "Ekiplere ve toplanma alanlarına su, yemek ve yakıt gönder",
    why: "Çalışma günlerce sürer." });
  return t;
}
