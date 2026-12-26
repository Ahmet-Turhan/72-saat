// Birimler ve işler: masa işi belediyenin müdürlüğüne iletir, ekibi birimin koordinatörü çıkarır. Dış kurumdan yalnız istenir (kararı o kurum verir).
/** Fethiye Belediyesi'nin afette iş alan müdürlükleri (2025 faaliyet raporundaki şema). Kimin hangi işi yaptığı öneridir. */
export type Dept = "Zabıta" | "Fen İşleri" | "Makine İkmal" | "Temizlik İşleri" | "Park ve Bahçeler" | "Sosyal Yardım İşleri" | "Veteriner İşleri" | "Muhtarlık İşleri" | "Afet İşleri" | "Basın Yayın";
export type Owner = Dept | "Nöbetçi görevli" | "Muhtar" | "Büyükşehir İtfaiyesi" | "Büyükşehir Ulaşım" | "MUSKİ" | "DSİ" | "Orman idaresi" | "112 Sağlık" | "Emniyet veya Jandarma" | "Sahil Güvenlik" | "AFAD" | "Elektrik dağıtım";
export const DEPTS: Dept[] = ["Zabıta", "Fen İşleri", "Makine İkmal", "Temizlik İşleri", "Park ve Bahçeler", "Sosyal Yardım İşleri", "Veteriner İşleri", "Muhtarlık İşleri", "Afet İşleri", "Basın Yayın"];
export const DUTIES: Owner[] = ["Nöbetçi görevli", ...DEPTS, "Muhtar"];
/** Birimin kendi sözüyle ne zaman çıkabileceği: hesaplanmış varış süresi değildir. */
export type Leave = "now" | "half" | "later";
export const LEAVE: Record<Leave, string> = { now: "Hemen", half: "Yarım saat içinde", later: "Daha geç" };
export type Lack = "staff" | "vehicle" | "fuel" | "gear" | "comms" | "rest";
export const LACK: Record<Lack, string> = { staff: "Personel", vehicle: "Araç", fuel: "Yakıt", gear: "Malzeme", comms: "Telsiz veya telefon", rest: "Dinlenme, vardiya" };
/** Birimin bildirdiği durum (sunucu: depts.py). Boş: bildirilmedi. */
export interface DeptState { name: Dept; ready: number | null; staff: number | null; leave: Leave | null; base: string | null; stock: Record<string, number>; lacks: Lack[]; note: string | null; at: string | null }
/** Her birime sorulan araç ve malzeme. Listenin kendisi öneridir, sayıları birim yazar. */
export const STOCK: Record<Dept, [string, string][]> = {
  "Zabıta": [["car", "Ekip aracı"], ["moto", "Motosiklet"], ["speaker", "Anons aracı"], ["barrier", "Bariyer"]],
  "Fen İşleri": [["loader", "İş makinesi"], ["truck", "Kamyon"], ["pump", "Motopomp"], ["generator", "Jeneratör"]],
  "Makine İkmal": [["van", "Yolcu taşıma aracı"], ["tow", "Çekici"], ["fuel", "Yakıt tankeri"], ["repair", "Gezici tamir aracı"]],
  "Temizlik İşleri": [["tanker", "Su tankeri"], ["truck", "Kamyon"], ["sweeper", "Yol süpürme aracı"]],
  "Park ve Bahçeler": [["saw", "Motorlu testere"], ["lift", "Sepetli araç"], ["truck", "Kamyonet"], ["tanker", "Su tankeri"]],
  "Sosyal Yardım İşleri": [["access", "Engelli taşıma aracı"], ["meal", "Dağıtılabilecek yemek"], ["blanket", "Battaniye"], ["bed", "Yatak"]],
  "Veteriner İşleri": [["animal", "Hayvan taşıma aracı"], ["cage", "Taşıma kafesi"], ["vet", "Veteriner hekim"]],
  "Muhtarlık İşleri": [["reached", "Ulaşılan muhtar"], ["silent", "Ulaşılamayan muhtar"]],
  "Afet İşleri": [["rescue", "Eğitimli kurtarma personeli"], ["tent", "Çadır"], ["generator", "Jeneratör"], ["light", "Aydınlatma seti"]],
  "Basın Yayın": [["speaker", "Taşınabilir hoparlör"], ["camera", "Kamera"]],
};
const low = (s: string) => s.toLocaleLowerCase("tr");
/** "3 ekip hazır, 14 kişi, yarım saat içinde çıkabilir" */
export const readyText = (d: DeptState | undefined) => (!d ? "" : [d.ready == null ? "" : d.ready ? `${d.ready} ekip hazır` : "hazır ekip yok", d.staff == null ? "" : `${d.staff} kişi görevde`, d.leave ? `${low(LEAVE[d.leave])} çıkabilir` : ""].filter(Boolean).join(", "));
export const stockText = (d: DeptState | undefined) => (d ? STOCK[d.name].filter(([k]) => d.stock[k] != null).map(([k, t]) => `${d.stock[k]} ${low(t)}`).join(", ") : "");
export const lackText = (d: DeptState | undefined) => (d?.lacks.length ? `Eksiği: ${d.lacks.map((k) => low(LACK[k])).join(", ")}` : "");

/** Sahadaki ekibin masadan istediği destek (sunucu: incidents.py Help). */
export type HelpNeed = "people" | "medical" | "machine" | "blocked";
export const NEED: Record<HelpNeed, string> = { people: "Daha çok ekip", medical: "Ambulans", machine: "İş makinesi", blocked: "Yol kapalı, gidemiyorum" };
export type UnitState = "asked" | "ready" | "enroute" | "onscene" | "done" | "cancelled";
/** İş nasıl bitti. */
export type Result = "full" | "part" | "handover";
export const RESULT: Record<Result, string> = { full: "Tamamı bitti", part: "Bir kısmı kaldı", handover: "Başka birim sürdürmeli" };
/** Birime iletilen iş ya da dış kurumdan istenen araç. `count`: çıkan ekip sayısı; `name`: yalnız eski kayıtlarda. */
export interface Unit { id: string; type: string; owner: Owner; count: number; place: string; task: string | null; state: UnitState; at?: string; note?: string | null; reply?: string | null; people?: number | null; gear?: string | null; leave?: Leave | null; result?: Result | null; team?: number | null; name?: string | null }
/** Birimin açık olaydaki işi. */
export interface Duty { incident: number; unit: Unit }
export interface UnitType { key: string; label: string; owner: Owner; ext?: true }
export const UNIT_TYPES: UnitType[] = [
  { key: "patrol", label: "Yol kapatma, çevre güvenliği, yoklama", owner: "Zabıta" },
  { key: "speaker", label: "Anons aracı", owner: "Zabıta" },
  { key: "loader", label: "İş makinesi ve kamyon", owner: "Fen İşleri" },
  { key: "pump", label: "Su boşaltma (motopomp)", owner: "Fen İşleri" },
  { key: "fuel", label: "Yakıt ve araç onarımı", owner: "Makine İkmal" },
  { key: "van", label: "Yolcu taşıma aracı", owner: "Makine İkmal" },
  { key: "tanker", label: "Su tankeri", owner: "Temizlik İşleri" },
  { key: "tree", label: "Devrilen ağaç ve dal kaldırma", owner: "Park ve Bahçeler" },
  { key: "access", label: "Engelli ve hasta taşıma", owner: "Sosyal Yardım İşleri" },
  { key: "supply", label: "Yemek, su ve barınma", owner: "Sosyal Yardım İşleri" },
  { key: "animal", label: "Hayvan taşıma", owner: "Veteriner İşleri" },
  { key: "heads", label: "Muhtarla irtibat", owner: "Muhtarlık İşleri" },
  { key: "rescue", label: "Arama kurtarma eğitimi almış personel", owner: "Afet İşleri" },
  { key: "press", label: "Halka duyuru", owner: "Basın Yayın" },
  { key: "engine", label: "İtfaiye aracı", owner: "Büyükşehir İtfaiyesi", ext: true },
  { key: "bus", label: "Otobüs", owner: "Büyükşehir Ulaşım", ext: true },
  { key: "muski", label: "Vidanjör ve su arıza ekibi", owner: "MUSKİ", ext: true },
  { key: "dsi", label: "DSİ iş makinesi", owner: "DSİ", ext: true },
  { key: "heli", label: "Yangın helikopteri", owner: "Orman idaresi", ext: true },
  { key: "plane", label: "Yangın uçağı", owner: "Orman idaresi", ext: true },
  { key: "drone", label: "Gözetleme İHA'sı", owner: "Orman idaresi", ext: true },
  { key: "forest", label: "Orman arazözü ve ekibi", owner: "Orman idaresi", ext: true },
  { key: "dozer", label: "Dozer", owner: "Orman idaresi", ext: true },
  { key: "ambulance", label: "Ambulans", owner: "112 Sağlık", ext: true },
  { key: "traffic", label: "Trafik ekibi", owner: "Emniyet veya Jandarma", ext: true },
  { key: "boat", label: "Sahil Güvenlik botu", owner: "Sahil Güvenlik", ext: true },
  { key: "afad", label: "AFAD ekibi", owner: "AFAD", ext: true },
  { key: "power", label: "Elektrik arıza ekibi", owner: "Elektrik dağıtım", ext: true },
];
export const typeOf = (key: string): UnitType => UNIT_TYPES.find((t) => t.key === key) ?? { key, label: key, owner: "Nöbetçi görevli" };
export const isExt = (u: Pick<Unit, "type">) => !!typeOf(u.type).ext;
const STATE: Record<UnitState, string> = { asked: "İletildi, yanıt bekleniyor", ready: "Kabul etti, hazırlanıyor", enroute: "Yolda", onscene: "Görev yerinde", done: "İşi bitti", cancelled: "Geri çekildi" };
export const stateText = (u: Pick<Unit, "type" | "state" | "reply">) => (isExt(u) && u.state === "asked" ? "İstendi, yanıt bekleniyor" : u.state === "cancelled" && isExt(u) ? "Gelmiyor" : u.state === "cancelled" && u.reply ? "Yapamıyor" : STATE[u.state]);
/** Birimin iş için verdiği yanıtın ayrıntısı. */
export const answerText = (u: Unit) => [u.people && `${u.people} kişi`, u.state === "ready" && u.leave && `${low(LEAVE[u.leave])} çıkacak`, u.gear && `yanında ${low(u.gear)}`, u.state === "done" && u.result && u.result !== "full" && low(RESULT[u.result])].filter(Boolean).join(", ");
/** Sıradaki adım: düğmenin yazısı ve yeni durum. */
export const nextOf = (u: Pick<Unit, "type" | "state">): [string, UnitState] | undefined => (u.state === "asked" && !isExt(u) ? ["Kabul etti", "ready"] : ({ asked: ["Yola çıktı", "enroute"], ready: ["Yola çıktı", "enroute"], enroute: ["Vardı", "onscene"], onscene: ["İşi bitti", "done"] } as Partial<Record<UnitState, [string, UnitState]>>)[u.state]);
export const active = (u: Unit) => u.state !== "done" && u.state !== "cancelled";
/** Açık olaylarda her birimin süren işleri. */
export function jobsOf(l: { id: number; closed: boolean; units: Unit[] }[]) {
  const m = new Map<Owner, Duty[]>();
  for (const i of l) if (!i.closed) for (const u of i.units) if (active(u) && !isExt(u)) m.set(u.owner, [...(m.get(u.owner) ?? []), { incident: i.id, unit: u }]);
  return m;
}
export const unitName = (u: Unit) => u.name ?? (isExt(u) ? `${u.count > 1 ? `${u.count} ` : ""}${typeOf(u.type).label}` : u.count > 1 ? `${u.owner} (${u.count} ekip)` : u.owner);
/** Birimden ya da dış kurumdan bu kadar dakikadır yanıt yoksa ekran hatırlatır (öneri değeri, resmî süre değil). */
export const REMIND_MIN = 10;
