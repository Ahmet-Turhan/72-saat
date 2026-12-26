// Fethiye'nin depreme hazırlık eksikleri: hepsi eldeki veriden hesaplanır. Puan verilmez; ne yapılacağı ve kimin yapacağı öneridir.
import { nearest, num, rough, shortKm, type Access, type Exit, type LonLat, type MapInfo } from "./data";
import { isLowSite, shoreOf, shoreSum } from "./coast";
import { kmBearing } from "./geo";
import { HELI_KM, heliCrowded, heliNear, heliText } from "./heli";
import { OFFICIAL, READY, farPlaces, singleIn, sites } from "./readiness";
import { DEPTS, type DeptState } from "./units";

export interface Gap { key: string; title: string; why: string; todo: string; who: string; places: { name: string; at: LonLat; text?: string }[] }
export const FAR_KM = 15, STATE_TEXT = { open: "Açık", plan: "Planlandı", done: "Bitti" } as const, ASK_TEXT = { open: "Bilinmiyor", plan: "İstendi", done: "Elimizde" } as const;
const D = READY.district;

/** Haritadaki en yakın yere kuş uçuşu FAR_KM'den uzak yerleşimler, kalabalık olan önce. */
function farFrom(info: MapInfo, key: "hospital" | "fire_station") {
  const to = info.facilities[key];
  return info.places.filter((p) => p[4] === D && p[5]).map((p) => ({ name: p[0], at: [p[2], p[3]] as LonLat, pop: p[5]!, km: Math.min(...to.map((f) => kmBearing([p[2], p[3]], [f[1], f[2]]).km)) }))
    .filter((p) => p.km > FAR_KM).sort((a, b) => b.pop - a.pop).map((p) => ({ ...p, text: `${rough(p.pop)} kişi, ${shortKm(p.km)}` }));
}

export interface Neck { places: Exit[]; people: number; at: LonLat; bridge: { name: string | null; at: LonLat } | null }
/** Tek bir yer kapanınca birlikte yolsuz kalan yerleşimler, kalabalık olan önce. `at`: ortak yolun orta noktası; `bridge`: o yolun üstündeki köprü. */
export function necksOf(info: MapInfo, single: Access): Neck[] {
  const pop = new Map(info.places.map((p) => [`${p[2]},${p[3]}`, p[5] ?? 0])), on = new Map<string, { line: LonLat[]; places: Exit[] }>();
  for (const e of singleIn(info, single, D)) for (const line of e.road!.lines) { const k = line.join(), had = on.get(k); if (had) had.places.push(e); else on.set(k, { line, places: [e] }); }
  const long = (l: LonLat[]) => l.slice(1).reduce((s, p, i) => s + kmBearing(l[i], p).km, 0), left = [...on.values()].sort((a, b) => b.places.length - a.places.length || long(b.line) - long(a.line)), seen = new Set<Exit>(), out: Neck[] = [];
  for (const { line, places } of left) {
    if (places.some((p) => seen.has(p))) continue;   // daha büyük bir grubun parçası
    places.forEach((p) => seen.add(p));
    const lines = left.filter((x) => x.places.length === places.length && x.places[0] === places[0]).map((x) => x.line);
    const b = (info.facilities.bridge ?? []).find(([, x, y]) => lines.some((l) => l.some((p, i) => (i ? off([x, y], l[i - 1], p) : kmBearing([x, y], p).km) < 0.03)));
    out.push({ places, people: places.reduce((s, p) => s + pop.get(p.at.join())!, 0), at: line[Math.floor(line.length / 2)], bridge: b ? { name: b[0], at: [b[1], b[2]] } : null });
  }
  return out.sort((a, b) => b.people - a.people);
}
/** Noktanın doğru parçasına uzaklığı (km). */
function off(p: LonLat, a: LonLat, b: LonLat): number {
  const k = 111.32 * Math.cos((p[1] * Math.PI) / 180), ax = (a[0] - p[0]) * k, ay = (a[1] - p[1]) * 111.32, dx = (b[0] - a[0]) * k, dy = (b[1] - a[1]) * 111.32, n = dx * dx + dy * dy, t = n ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / n)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

export function gapsOf(info: MapInfo, necks: Neck[], depts: DeptState[]): Gap[] {
  const far = farPlaces(info), shore = shoreOf(info, D, 1), sum = shoreSum(shore), low = OFFICIAL.filter((a) => a.coast === "low"), health = sites(info, "hospital", D).filter((s) => isLowSite("hospital", s.at));
  const schools = info.facilities.school.filter(([, x, y]) => isLowSite("school", [x, y]) && nearest(info, [x, y])?.n[4] === D), doctor = farFrom(info, "hospital"), fire = farFrom(info, "fire_station"), over = necks.filter((n) => n.bridge), crowded = heliCrowded(info), noHeli = necks.flatMap((n) => n.places).map((e) => ({ e, h: heliNear(info, e.at) })).filter((x) => x.h && x.h.km > HELI_KM), quiet = depts.filter((d) => d.ready == null).length;
  const total = (l: { pop: number }[]) => rough(l.reduce((a, p) => a + p.pop, 0)), cut = necks.reduce((a, n) => a + n.places.length, 0), one = (n: Neck) => n.places.map((p) => p.name).slice(0, 3).join(", ") + (n.places.length > 3 ? ` ve ${n.places.length - 3} yer` : "");
  const all: (Gap | false)[] = [
    far.length > 0 && { key: "uzak-alan", title: `${rough(READY.far_people)} kişi toplanma alanına 1 km'den uzak`, why: "Yaklaşık 15 dakikalık yürüyüşten uzakta oturuyorlar.", todo: "Kalabalık olandan başlayarak yeni alan belirle, tabelasını koy, listeyi kaymakamlığa bildir.", who: "Afet İşleri, Emlak ve İstimlak", places: far.map((f) => ({ name: f.name, at: f.at, text: `${rough(f.far)} kişi uzakta` })) },
    cut > 0 && { key: "tek-yol", title: `${cut} yerleşimin tek araç yolu var`, why: "Yol bir yerden kapanınca araç giremez. Aşağıda hangi yerlerin birlikte koptuğu yazıyor.", todo: "Her yol için iş makinesinin bekleyeceği yeri ve yürüyerek ya da denizden ulaşımı önceden belirle.", who: "Fen İşleri", places: necks.map((n) => ({ name: one(n), at: n.at, text: `${rough(n.people)} kişi` })) },
    noHeli.length > 0 && { key: "heli-yok", title: `Tek yollu ${noHeli.length} yerleşimin yakınında helikopter inecek yer yok`, why: `Yolu kapanırsa hasta helikopterle de alınamayabilir: haritadaki en yakın pist ya da saha ${HELI_KM} km'den uzak.`, todo: "Her yerleşimde 50 x 50 metre düz, üstünden elektrik teli geçmeyen boş bir yer belirle. Resmî kullanım için valiliğin görüşü ve Sivil Havacılık bildirimi gerekir.", who: "Fen İşleri, Afet İşleri", places: noHeli.map(({ e, h }) => ({ name: e.name, at: e.at, text: `en yakını: ${heliText(h!)}` })) },
    crowded.length > 0 && { key: "heli-kalabalik", title: `${crowded.length} saha hem toplanma alanı hem helikopter yeri`, why: "Kalabalıkken helikopter inemez: insanların en az 60 metre uzakta durması gerekir.", todo: "Her saha için hangisi olacağına karar ver; helikoptere ayrılıyorsa halka yakındaki başka alanı göster.", who: "Afet İşleri, Zabıta", places: crowded.map((c) => ({ name: c.name, at: c.at, text: "toplanma alanı" })) },
    over.length > 0 && { key: "kopru", title: `${over.length} yerde tek yol köprüden geçiyor`, why: "Köprü hasar görürse arkasındaki yerleşimlere araçla gidilemez.", todo: "Köprünün depreme dayanımını yolun sahibinden (Karayolları ya da Büyükşehir) sor, geçici geçiş yerini belirle.", who: "Fen İşleri", places: over.map((n) => ({ name: one(n), at: n.bridge!.at, text: n.bridge!.name ?? "adsız yol üstündeki köprü" })) },
    sum.people > 0 && { key: "kiyi-yol", title: `${rough(sum.people)} kişi alçak kıyıda oturuyor`, why: `${rough(sum.far)} kadarı yüksek yere yoldan 1 km'den uzak. Yakın bir depremde dalga 20 dakika içinde gelebilir.`, todo: "Yürüyüş yollarını ve levhaları belirle, yılda bir yürüyerek dene.", who: "Afet İşleri, Fen İşleri", places: shore.slice(0, 10).map((p) => ({ name: p.name, at: p.at, text: `${rough(p.people)} kişi` })) },
    low.length > 0 && { key: "kiyi-alan", title: `${low.length} toplanma alanı alçak kıyıda`, why: "Depremde kullanılır ama tsunami uyarısında buralara gidilmez.", todo: "Bu alanlara \"tsunamide yükseğe çıkın\" levhası ve yön oku koy.", who: "Afet İşleri, Fen İşleri", places: low.map((a) => ({ name: a.name, at: [a.lon, a.lat], text: a.hood ?? undefined })) },
    health.length + schools.length > 0 && { key: "kiyi-saglik", title: `${health.length} sağlık yeri ve ${schools.length} okul alçak kıyıda`, why: "Tsunami uyarısında boşaltılmaları gerekir.", todo: "Yüksekteki yedek yeri İlçe Sağlık ve İlçe Milli Eğitim müdürlükleriyle konuş.", who: "Afet İşleri", places: [...health.map((s) => ({ name: s.name, at: s.at, text: "sağlık" })), ...schools.map(([n, x, y]) => ({ name: n ?? "Okul", at: [x, y] as LonLat, text: "okul" }))] },
    doctor.length > 0 && { key: "uzak-saglik", title: `${doctor.length} yerleşim sağlık yerine ${FAR_KM} km'den uzak`, why: `Kuş uçuşu ölçüldü, yoldan daha uzundur. Toplam ${total(doctor)} kişi.`, todo: "İlk yardım eğitimi ve mahalle ilk yardım çantası planla, İlçe Sağlık'a bildir.", who: "Sosyal Yardım İşleri", places: doctor },
    fire.length > 0 && { key: "uzak-itfaiye", title: `${fire.length} yerleşim itfaiyeye ${FAR_KM} km'den uzak`, why: `Kuş uçuşu ölçüldü. Toplam ${total(fire)} kişi.`, todo: "Büyükşehir İtfaiyesi ile mahalle yangın tankeri ve gönüllü ekip konuş.", who: "Afet İşleri", places: fire },
    quiet > 0 && depts.length > 0 && { key: "birim", title: `${quiet} birim afette kaç ekip çıkaracağını bildirmedi`, why: `${num(DEPTS.length)} birimden ${depts.length - quiet} tanesinin hazır ekip sayısı yazılı.`, todo: "Birimleri ara, sayıyı \"Birimler ve araçlar\" penceresine yaz.", who: "Nöbetçi görevli", places: [] },
  ];
  return all.filter((g): g is Gap => !!g);
}
/** Açık veride olmayan bilgiler ve kimde olduğu. */
export const UNKNOWN: { key: string; title: string; who: string }[] = [
  { key: "bilgi-alan", title: "Toplanma alanlarının büyüklüğü, suyu, tuvaleti, elektriği", who: "Belediye, Afet İşleri" },
  { key: "bilgi-barinma", title: "Geçici barınma alanlarının yeri (9 alan olduğu açıklandı)", who: "Belediye, Afet İşleri" },
  { key: "bilgi-bina", title: "Binaların yaşı, kat sayısı ve riskli yapı listesi", who: "Belediye, Yapı Kontrol" },
  { key: "bilgi-zemin", title: "Bakanlık onaylı mikrobölgeleme haritası", who: "Belediye, İmar ve Şehircilik" },
  { key: "bilgi-siginak", title: "Sığınak envanteri", who: "Fethiye Kaymakamlığı" },
  { key: "bilgi-hidrant", title: "Hidrantların yeri", who: "Büyükşehir İtfaiyesi, MUSKİ" },
  { key: "bilgi-helikopter", title: "Afette kullanılacak helikopter iniş yerlerinin resmî listesi", who: "AFAD İl Müdürlüğü, İl Sağlık, Orman İşletme" },
  { key: "bilgi-yardim", title: "Yardımsız çıkamayacak kişilerin mahalle başına sayısı (ad değil, sayı)", who: "Sosyal Yardım İşleri, İlçe Sağlık" },
];
