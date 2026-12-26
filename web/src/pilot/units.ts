// Ekip ve araçlar: belediye kendi birimini görevlendirir, dış kurumdan yalnız istenir (kararı o kurum verir).
export type Owner = "Nöbetçi görevli" | "Zabıta" | "Fen İşleri" | "Ulaşım" | "Sosyal Hizmetler" | "Veteriner İşleri" | "Basın" | "Muhtar"
  | "Büyükşehir İtfaiyesi" | "Orman idaresi" | "112 Sağlık" | "Emniyet veya Jandarma" | "Sahil Güvenlik" | "AFAD" | "Elektrik dağıtım";
export const DUTIES: Owner[] = ["Nöbetçi görevli", "Zabıta", "Fen İşleri", "Ulaşım", "Sosyal Hizmetler", "Veteriner İşleri", "Basın", "Muhtar"];

/** Sahadaki ekibin masadan istediği destek (sunucu: incidents.py Help). */
export type HelpNeed = "people" | "medical" | "machine" | "blocked";
export const NEED: Record<HelpNeed, string> = { people: "Daha çok ekip", medical: "Ambulans", machine: "İş makinesi", blocked: "Yol kapalı, gidemiyorum" };
export type UnitState = "asked" | "ready" | "enroute" | "onscene" | "done" | "cancelled";
export interface Unit { id: string; type: string; owner: Owner; count: number; place: string; task: string | null; state: UnitState; at?: string; team?: number | null; name?: string | null }
/** Belediyenin kayıtlı ekibi ya da aracı (sunucu: teams.py). `example`: ilk açılışta gelen örnek kayıt. */
export interface Team { id: number; type: string; name: string; place: string; lon: number; lat: number; example: boolean }
/** Ekibin açık olaydaki görevi. */
export interface Duty { incident: number; unit: Unit }
export interface UnitType { key: string; label: string; owner: Owner; ext?: true }
export const UNIT_TYPES: UnitType[] = [
  { key: "tanker", label: "Su tankeri", owner: "Fen İşleri" },
  { key: "pump", label: "Motopomp veya vidanjör", owner: "Fen İşleri" },
  { key: "loader", label: "Kepçe veya kamyon", owner: "Fen İşleri" },
  { key: "bus", label: "Otobüs", owner: "Ulaşım" },
  { key: "access", label: "Engelli ve hasta taşıma aracı", owner: "Sosyal Hizmetler" },
  { key: "supply", label: "Su, yemek ve yakıt ekibi", owner: "Sosyal Hizmetler" },
  { key: "patrol", label: "Zabıta ekibi", owner: "Zabıta" },
  { key: "speaker", label: "Anons aracı", owner: "Zabıta" },
  { key: "animal", label: "Hayvan taşıma aracı", owner: "Veteriner İşleri" },
  { key: "engine", label: "İtfaiye aracı", owner: "Büyükşehir İtfaiyesi", ext: true },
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
export const STATE: Record<UnitState, string> = { asked: "İstendi, yanıt bekleniyor", ready: "Hazırlanıyor", enroute: "Yolda", onscene: "Görev yerinde", done: "Görevi bitti", cancelled: "Gelmiyor" };
/** Sıradaki adım: düğmenin yazısı ve yeni durum. */
export const NEXT: Partial<Record<UnitState, [string, UnitState]>> = { asked: ["Yola çıktı", "enroute"], ready: ["Yola çıktı", "enroute"], enroute: ["Vardı", "onscene"], onscene: ["Görevi bitti", "done"] };
export const dutiesOf = (l: { id: number; closed: boolean; units: Unit[] }[]) => new Map<number, Duty>(l.filter((i) => !i.closed).flatMap((i) => i.units.filter((u) => u.team != null && active(u)).map((u) => [u.team!, { incident: i.id, unit: u }] as [number, Duty])));
export const active = (u: Unit) => u.state !== "done" && u.state !== "cancelled";
export const unitName = (u: Unit) => u.name ?? `${u.count > 1 ? `${u.count} ` : ""}${typeOf(u.type).label}`;
/** Dış kurumdan bu kadar dakikadır yanıt yoksa ekran hatırlatır (öneri değeri, resmî süre değil). */
export const REMIND_MIN = 10;
