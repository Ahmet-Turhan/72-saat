// Özet panosu: olayın sayıları ve ilgilenilmesi gereken işler. Yalnız kayıttaki bilgiden çıkar, tahmin içermez.
import type { Hood, HoodNeed, Incident, LonLat, Report, ReportKind, Roads } from "./data";
import { factsOf } from "./quakeLogic";
import { PHASES, phaseOf } from "./tasks";
import { NEED, REMIND_MIN, RESULT, active, isExt, typeOf, unitName, type HelpNeed, type Owner } from "./units";

/** Bildirimin iletilebileceği belediye işleri ve istenebilecek dış kurum ekipleri. */
const HELP: Partial<Record<ReportKind, { text: string; own: string[]; ext: string[] }>> = {
  trapped: { text: "Mahsur kalan var", own: ["patrol", "loader", "rescue"], ext: ["afad", "ambulance", "engine", "boat"] },
  collapse: { text: "Yıkık bina", own: ["patrol", "loader", "rescue"], ext: ["afad", "ambulance", "engine"] },
  fire: { text: "Yangın", own: ["tanker", "patrol"], ext: ["engine"] },
  smoke: { text: "Yoğun duman", own: ["patrol", "heads"], ext: ["forest", "engine"] },
  landslide: { text: "Heyelan", own: ["loader", "patrol"], ext: ["traffic", "afad"] },
  unreached: { text: "Ulaşılamadı", own: ["patrol", "heads"], ext: ["traffic"] },
  flooded: { text: "Su baskını", own: ["pump", "loader"], ext: ["muski", "engine"] },
};
/** Sahadan istenen desteğe karşılık gönderilebilecekler. */
const GIVE: Record<HelpNeed, { own: string[]; ext: string[] }> = { people: { own: ["patrol", "loader"], ext: ["afad"] }, medical: { own: ["access"], ext: ["ambulance"] }, machine: { own: ["loader"], ext: ["dozer"] }, blocked: { own: ["loader"], ext: ["traffic"] } };
const ORDER = Object.keys(HELP) as ReportKind[];
export interface Send { name: string; at: LonLat; own: string[]; ext: string[]; text: string }
export function sendOf(r: Report): Send | null { const h = HELP[r.kind]; return h ? { name: r.place, at: r.at, own: h.own, ext: h.ext, text: [h.text, factsOf(r)].filter(Boolean).join(", ") } : null; }
/** Muhtarın yazdığı ihtiyaca karşılık gelen işler. */
const NEEDS: Record<HoodNeed | "road" | "water" | "power" | "phone", { own?: string[]; ext?: string[] }> = {
  medical: { own: ["access"], ext: ["ambulance"] }, carry: { own: ["access", "van"] }, machine: { own: ["loader"] }, shelter: { own: ["supply"] }, food: { own: ["supply", "tanker"] }, animal: { own: ["animal"] },
  road: { own: ["loader", "patrol"] }, water: { own: ["tanker"], ext: ["muski"] }, power: { ext: ["power"] }, phone: { own: ["patrol"] } };
export function hoodSend(h: Hood): Send | null {
  const l = [...h.needs, ...(["road", "water", "power", "phone"] as const).filter((k) => h[k] === "bad")].map((k) => NEEDS[k]);
  return l.length ? { name: h.place, at: h.at, own: [...new Set(l.flatMap((x) => x.own ?? []))], ext: [...new Set(l.flatMap((x) => x.ext ?? []))], text: "Mahallenin ihtiyacı" } : null;
}
export interface Alert { id: string; text: string; place?: string; act?: ["send", Send] | ["tab", "gorev" | "ekip"] }

/** İlgilenilecek işler, en acil olan önce. Bir yer için birime iş yazıldıysa o bildirim listeden düşer; birim yapamıyorsa geri gelir. */
export function alertsOf(i: Incident, tasks: { id: string; state: "ok" | "off" }[], roads: Roads | null, now: number, shore: (place: string) => boolean, locate: (place: string) => LonLat | undefined): Alert[] {
  if (i.closed) return [];
  // yerin adı → oraya son iş ne zaman yazıldı: sonradan gelen ya da değişen bildirim yeniden listeye girer
  const born = new Map<string, string>(), helped = new Map<string, string>();
  for (const e of i.log) if (e.kind === "unit" && !born.has(e.unit!.id)) born.set(e.unit!.id, e.at);
  for (const u of i.units) if (u.state !== "cancelled" && (helped.get(u.place) ?? "") < born.get(u.id)!) helped.set(u.place, born.get(u.id)!);
  const out: Alert[] = [], seen = new Set<string>();
  const wet = i.units.filter((u) => !isExt(u) && active(u) && shore(u.place));
  if (wet.length) out.push({ id: "kiyi", text: "Kıyıdaki ekibi yükseğe çek", place: wet.map((u) => `${unitName(u)} (${u.place})`).join(", "), act: ["tab", "ekip"] });
  // destek isteği: aynı yer için sonradan yeni bir iş yazılınca ya da ekip "gerek kalmadı" deyince düşer
  for (const h of i.help) {
    const u = i.units.find((x) => x.id === h.id), since = i.log.reduce((m, e, k) => (e.kind === "help" && e.help!.id === h.id ? k : m), 0), known = new Set(i.log.slice(0, since).filter((e) => e.kind === "unit").map((e) => e.unit!.id));
    if (!u || !active(u) || i.log.slice(since).some((e) => e.kind === "unit" && !known.has(e.unit!.id) && e.unit!.place === u.place)) continue;
    const at = i.reports.find((r) => r.place === u.place)?.at ?? locate(u.place), text = `${unitName(u)} destek istiyor: ${NEED[h.need].toLocaleLowerCase("tr")}`;
    out.push({ id: `d-${h.id}`, text, place: u.place, act: at && !shore(u.place) ? ["send", { name: u.place, at, ...GIVE[h.need], text }] : ["tab", "ekip"] });
  }
  // yarım kalan iş: aynı yere sonradan yeni bir iş yazılınca düşer
  for (const u of i.units) if (u.state === "done" && u.result && u.result !== "full" && !i.units.some((x) => x.place === u.place && born.get(x.id)! > u.at!)) {
    const at = i.reports.find((r) => r.place === u.place)?.at ?? locate(u.place), text = `${unitName(u)}: ${RESULT[u.result].toLocaleLowerCase("tr")}${u.reply ? ` (${u.reply})` : ""}`;
    out.push({ id: `y-${u.id}`, text, place: u.place, act: at && !shore(u.place) ? ["send", { name: u.place, at, own: [u.type], ext: [], text }] : ["tab", "ekip"] });
  }
  for (const k of ORDER.filter((x) => x !== "flooded")) add(k);
  for (const u of i.units) if (u.state === "asked") {
    const min = Math.floor((now - Date.parse(u.at!)) / 60_000);
    if (min >= REMIND_MIN) out.push({ id: u.id, text: `${min} dakikadır yanıt yok: ${unitName(u)}`, place: u.owner, act: ["tab", "ekip"] });
  }
  if (roads?.cut.length) out.push({ id: "cut", text: "Araç yolu kalmadı", place: roads.cut.map((e) => e.name).join(", ") });
  if (i.plan) { const n = tasks.filter((t) => t.state === "ok" && phaseOf(t.id) === 0 && (i.progress[t.id]?.state ?? "todo") === "todo").length; if (n) out.push({ id: "ilk", text: `${n} görev başlamadı`, place: PHASES[0], act: ["tab", "gorev"] }); }
  add("flooded");
  return out;
  function add(k: ReportKind) {
    const h = HELP[k]!;
    for (const r of i.reports) if (r.kind === k && (helped.get(r.place) ?? "") < (r.told ?? "x") && !seen.has(k + r.place)) {
      seen.add(k + r.place);
      if (shore(r.place)) { out.push({ id: r.id, text: `${h.text}: uyarı kalkana kadar ekip girmesin`, place: `${r.place}, alçak kıyı` }); continue; }
      const no = i.units.filter((u) => u.place === r.place && u.state === "cancelled" && u.reply && !isExt(u)).at(-1);
      out.push({ id: r.id, text: sendOf(r)!.text, place: no ? `${r.place}. ${no.owner} yapamıyor: ${no.reply}` : r.place, act: ["send", sendOf(r)!] });
    }
  }
}
export function countsOf(i: Incident, tasks: { id: string; state: "ok" | "off" }[], now: number) {
  const on = tasks.filter((t) => t.state === "ok"), live = i.units.filter(active), ext = live.filter(isExt), own = live.filter((u) => !isExt(u));
  return { tasks: on.length, done: on.filter((t) => i.progress[t.id]?.state === "done").length, own: own.length, waiting: own.filter((u) => u.state === "asked").length, late: own.some((u) => u.state === "asked" && now - Date.parse(u.at!) >= REMIND_MIN * 60_000),
    asked: ext.filter((u) => u.state === "asked").length, coming: ext.filter((u) => u.state !== "asked").length };
}
/** Göreve uygun türler: önerilenler, sonra görevi yapacak birimin diğer işleri. */
export function wantOf(who: Owner, units: string[] | undefined, all: { key: string; owner: Owner; ext?: true }[]) {
  const u = units ?? [];
  return { own: [...new Set([...u.filter((k) => !typeOf(k).ext), ...all.filter((t) => !t.ext && t.owner === who).map((t) => t.key)])], ext: u.filter((k) => typeOf(k).ext) };
}
