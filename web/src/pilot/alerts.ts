// Özet panosu: olayın sayıları ve ilgilenilmesi gereken işler. Yalnız kayıttaki bilgiden çıkar, tahmin içermez.
import type { Incident, LonLat, ReportKind, Roads } from "./data";
import { PHASES, phaseOf } from "./tasks";
import { NEED, REMIND_MIN, active, typeOf, unitName, type Duty, type HelpNeed, type Owner, type Team } from "./units";

/** Bildirime gönderilebilecek belediye ekipleri ve istenebilecek dış kurum ekipleri. */
const HELP: Partial<Record<ReportKind, { text: string; own: string[]; ext: string[] }>> = {
  trapped: { text: "Mahsur kalan var", own: ["loader", "patrol"], ext: ["afad", "ambulance", "engine", "boat"] },
  collapse: { text: "Yıkık bina", own: ["loader", "patrol"], ext: ["afad", "ambulance", "engine"] },
  fire: { text: "Yangın", own: ["tanker", "patrol"], ext: ["engine"] },
  landslide: { text: "Heyelan", own: ["loader", "patrol"], ext: ["traffic", "afad"] },
  unreached: { text: "Ulaşılamadı", own: ["patrol"], ext: ["traffic"] },
  flooded: { text: "Su baskını", own: ["pump", "loader"], ext: ["engine"] },
};
/** Sahadan istenen desteğe karşılık gönderilebilecekler. */
const GIVE: Record<HelpNeed, { own: string[]; ext: string[] }> = { people: { own: ["patrol", "loader"], ext: ["afad"] }, medical: { own: ["access"], ext: ["ambulance"] }, machine: { own: ["loader"], ext: ["dozer"] }, blocked: { own: ["loader"], ext: ["traffic"] } };
const ORDER = Object.keys(HELP) as ReportKind[];
export interface Send { name: string; at: LonLat; own: string[]; ext: string[]; text: string }
export interface Alert { id: string; text: string; place?: string; act?: ["send", Send] | ["tab", "gorev" | "ekip"] }

/** İlgilenilecek işler, en acil olan önce. Bir yere ekip yazıldıysa o bildirim listeden düşer. */
export function alertsOf(i: Incident, tasks: { id: string; state: "ok" | "off" }[], roads: Roads | null, now: number, shore: (place: string) => boolean, locate: (place: string) => LonLat | undefined): Alert[] {
  if (i.closed) return [];
  const helped = new Set(i.units.filter((u) => u.state !== "cancelled").map((u) => u.place)), out: Alert[] = [], seen = new Set<string>();
  const wet = i.units.filter((u) => u.team != null && active(u) && shore(u.place));
  if (wet.length) out.push({ id: "kiyi", text: "Kıyıdaki ekibi yükseğe çek", place: wet.map((u) => `${unitName(u)} (${u.place})`).join(", "), act: ["tab", "ekip"] });
  // destek isteği: aynı yere sonradan yeni bir ekip yazılınca ya da ekip "gerek kalmadı" deyince düşer
  for (const h of i.help) {
    const u = i.units.find((x) => x.id === h.id), since = i.log.reduce((m, e, k) => (e.kind === "help" && e.help!.id === h.id ? k : m), 0), known = new Set(i.log.slice(0, since).filter((e) => e.kind === "unit").map((e) => e.unit!.id));
    if (!u || !active(u) || i.log.slice(since).some((e) => e.kind === "unit" && !known.has(e.unit!.id) && e.unit!.place === u.place)) continue;
    const at = i.reports.find((r) => r.place === u.place)?.at ?? locate(u.place), text = `${unitName(u)} destek istiyor: ${NEED[h.need].toLocaleLowerCase("tr")}`;
    out.push({ id: `d-${h.id}`, text, place: u.place, act: at && !shore(u.place) ? ["send", { name: u.place, at, ...GIVE[h.need], text }] : ["tab", "ekip"] });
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
    for (const r of i.reports) if (r.kind === k && !helped.has(r.place) && !seen.has(k + r.place)) {
      seen.add(k + r.place);
      if (shore(r.place)) { out.push({ id: r.id, text: `${h.text}: uyarı kalkana kadar ekip göndermeyin`, place: `${r.place}, alçak kıyı` }); continue; }
      out.push({ id: r.id, text: h.text, place: r.place, act: ["send", { name: r.place, at: r.at, own: h.own, ext: h.ext, text: h.text }] });
    }
  }
}
export function countsOf(i: Incident, tasks: { id: string; state: "ok" | "off" }[], teams: Team[], duty: Map<number, Duty>) {
  const on = tasks.filter((t) => t.state === "ok"), ext = i.units.filter((u) => active(u) && typeOf(u.type).ext);
  return { tasks: on.length, done: on.filter((t) => i.progress[t.id]?.state === "done").length, free: teams.filter((t) => !duty.has(t.id)).length,
    busy: i.units.filter((u) => active(u) && !typeOf(u.type).ext).length, asked: ext.filter((u) => u.state === "asked").length, coming: ext.filter((u) => u.state !== "asked").length };
}
/** Göreve uygun türler: önerilenler, sonra görevi yapacak birimin diğer ekipleri. */
export function wantOf(who: Owner, units: string[] | undefined, all: { key: string; owner: Owner; ext?: true }[]) {
  const u = units ?? [];
  return { own: [...new Set([...u.filter((k) => !typeOf(k).ext), ...all.filter((t) => !t.ext && t.owner === who).map((t) => t.key)])], ext: u.filter((k) => typeOf(k).ext) };
}
