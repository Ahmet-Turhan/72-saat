// Muhtarın ekranı: önce ne olduğu seçilir (deprem, yangın, sel), sonra yalnız o olayın soruları gelir.
import { useState } from "react";
import { clock, dayClock, describe, nearby, shortKm, type Entry, type HoodNeed, type Incident, type LonLat, type MapInfo, type ReportKind, type Works } from "./data";
import { BAD_NOTE } from "./Depts";
import { Mini, MoreForm, NoteBox, SAY, SEES, Seen, TITLE, ToldRow, Unsent, newReport, type Hazard } from "./FieldParts";
import { HOOD_NEED, hoodText } from "./Inbox";
import { onCoast } from "./coast";
import { useDraft } from "./local";
import { MarkIcon, type MarkKey } from "./marks";
import { magText, placeId } from "./quakeLogic";
import { OFFICIAL, areaName, isListed, nearestArea } from "./readiness";
import { active, stateText, unitName } from "./units";

export interface Place { name: string; at: LonLat; district: string | null }
const HAZARDS: [Hazard, MarkKey, string][] = [["earthquake", "collapse", "deprem"], ["wildfire", "fire", "orman yangını"], ["flood", "flooded", "sel"]];
const WORK: ["road" | "water" | "power" | "phone", string][] = [["road", "Mahallenin yolu"], ["water", "Su"], ["power", "Elektrik"], ["phone", "Telefon"]];
const REACH_KM = 15;   // yangın bu uzaklıktaki mahallelerin ekranına düşer
const fireAt = (info: MapInfo, i: Incident, at: LonLat) => nearby(info, i, i.wind, REACH_KM).find((n) => n.at.join() === at.join());
const mineOf = (i: Incident, place: Place) => i.reports.filter((r) => r.role === "Muhtar" && r.place === place.name);
const inWarning = (i: Incident, place: Place) => i.shore?.state === "warning" && onCoast(place.at);
const Shore = () => <p className="pf__stop" role="alert"><b>Tsunami uyarısı var.</b> Mahallenin alçak kıyıda kalan bölümü yürüyerek yükseğe çıksın. Uyarı resmen kalkmadan dönülmez.</p>;

/** Mahallenin genel durumu: ne çalışıyor, ne gerekiyor. */
function HoodState({ info, incident: i, place, send }: { info: MapInfo; incident: Incident; place: Place; send: (b: Entry) => void }) {
  const had = i.hoods.find((h) => h.place === place.name), { v, mine, set, clear } = useDraft(`${i.id}|durum|${place.at.join()}`, { road: had?.road ?? null, water: had?.water ?? null, power: had?.power ?? null, phone: had?.phone ?? null, needs: had?.needs ?? ([] as HoodNeed[]), note: had?.note ?? "", road_at: had?.road_at ?? null });
  const [open, setOpen] = useState(false), bad = BAD_NOTE.test(v.note);
  if (had && !open && !mine) return <section className="pf__form"><h2>Mahallenin durumu</h2><div className="pf__asked pf__asked--calm"><p><b>{hoodText(had) || "Sorun bildirmediniz"}</b></p>{had.note && <q>{had.note}</q>}<Seen t={had} /><button type="button" className="pbtn" onClick={() => setOpen(true)}>Güncelle</button></div></section>;
  return <section className="pf__form"><h2>Mahallenin durumu</h2>
    <div className="pf__works">{WORK.map(([k, label]) => <div key={k}><span>{label}</span><div className="pseg3 pf__seg" role="group" aria-label={label}>{(["ok", "bad"] as Works[]).map((s) => <button key={s} type="button" aria-pressed={v[k] === s} data-s={s!} onClick={() => { const n = v[k] === s ? null : s; set({ [k]: n, ...(k === "road" && n !== "bad" && { road_at: null }) }); }}>{s === "ok" ? (k === "road" ? "Açık" : "Var") : k === "road" ? "Kapalı" : "Yok"}</button>)}</div></div>)}</div>
    {v.road === "bad" && <div><h2>Yol nerede kapalı?</h2><p>{v.road_at ? "Yer seçildi. Değiştirmek için başka yere dokunun." : "Haritayı yakınlaştırıp kapanan yere dokunun."}</p><Mini info={info} incident={i} at={v.road_at ?? place.at} name={v.road_at ? "Yol burada kapalı" : ""} coast={false} zoom={13.5} onPick={(road_at) => set({ road_at })} /></div>}
    <h2>Neye ihtiyaç var?</h2><div className="pf__needs">{(Object.keys(HOOD_NEED) as HoodNeed[]).map((k) => <button key={k} type="button" aria-pressed={v.needs.includes(k)} onClick={() => set({ needs: v.needs.includes(k) ? v.needs.filter((x) => x !== k) : [...v.needs, k] })}>{HOOD_NEED[k]}</button>)}</div>
    <NoteBox label="Masaya not" value={v.note} set={(note) => set({ note })} hint="Üst mahallede yaşlılar evden çıkamıyor, köprünün ayağı oyuldu" />
    <Unsent on={mine} />
    <div className={had ? "pf__two" : undefined}>{had && <button type="button" className="pbtn" onClick={() => { clear(); setOpen(false); }}>Vazgeç</button>}<button type="button" className="pbtn pbtn--main pf__send" disabled={bad || !mine} onClick={() => { send({ kind: "hood", hood: { id: `h-${placeId(place.at).slice(2)}`, at: place.at, place: place.name, ...v, note: v.note.trim() || null }, role: "Muhtar" }); clear(); setOpen(false); }}>Durumu gönder</button></div></section>;
}

interface Props { info: MapInfo; place: Place; incidents: Incident[]; hazard: Hazard | null; pick: number | null; edit: string | null; go: (v: { hazard?: Hazard; pick?: number; edit?: string }, replace?: boolean) => void; back: () => void; send: (id: number, b: Entry) => void }
export function Hood({ info, place, incidents, hazard, pick, edit, go, back, send }: Props) {
  const near = (h: Hazard) => incidents.filter((i) => i.hazard === h && (h === "wildfire" ? !!fireAt(info, i, place.at) : i.district === place.district));
  if (!hazard) return <section className="pf__who"><h1>Mahallenizde ne oldu?</h1>
    {incidents.some((i) => near("earthquake").includes(i) && inWarning(i, place)) && <Shore />}
    <ul className="pf__haz">{HAZARDS.map(([h, icon]) => { const l = near(h), told = l.reduce((n, i) => n + mineOf(i, place).filter((r) => r.kind !== "ok").length, 0), fire = h === "wildfire" && l.map((i) => fireAt(info, i, place.at)!).sort((a, b) => a.km - b.km)[0];
      return <li key={h}><button type="button" data-open={l.length ? "1" : undefined} onClick={() => go({ hazard: h })}><MarkIcon k={icon} /><b>{TITLE[h]}</b><span>{!l.length ? "Masada açık kayıt yok" : [fire ? `${shortKm(fire.km)} uzakta${fire.downwind ? ", rüzgâr size doğru itiyor" : ""}` : l.length > 1 ? `${l.length} açık kayıt` : `Masa izliyor, ${dayClock(l[0].started_at)}`, told && `${told} bildiriminiz var`].filter(Boolean).join(". ")}</span><i aria-hidden="true">›</i></button></li>; })}</ul>
    <p className="pwarn">Can tehlikesi varsa önce 112'yi arayın.</p></section>;
  const list = near(hazard), i = list.length === 1 ? list[0] : list.find((x) => x.id === pick);
  if (!list.length) return <section className="pf__idle"><h1>Masada açık {HAZARDS.find(([h]) => h === hazard)![2]} kaydı yok</h1><p>{hazard === "wildfire" ? `Mahallenizin ${REACH_KM} km çevresinde açık yangın görünmüyor. ` : ""}Böyle bir durum varsa önce 112'yi, sonra belediyenin afet masasını arayın. Masa kaydı açınca sorular burada kendiliğinden çıkar.</p>
    <a className="pbtn pbtn--main" href="tel:112">112'yi ara</a><button type="button" className="pbtn" onClick={back}>Başka bir afet seç</button></section>;
  if (!i) return <section className="pf__who"><h1>Hangisi için yazacaksınız?</h1><ul>{list.map((x) => { const f = x.hazard === "wildfire" ? fireAt(info, x, place.at) : null; return <li key={x.id}><button type="button" onClick={() => go({ hazard, pick: x.id })}><b>{TITLE[x.hazard]}{x.quake ? `, ${magText(x.quake)}` : ""}</b><span>{dayClock(x.started_at)}{f && `. ${describe(info, [x.lon, x.lat])}, size ${shortKm(f.km)} uzakta`}</span></button></li>; })}</ul></section>;
  const tellAll = (b: Entry) => send(i.id, b);
  const found = edit && i.reports.find((r) => r.id === edit && r.role === "Muhtar");
  if (edit) return found ? <MoreForm key={found.id} info={info} incident={i} report={found} role="Muhtar" send={tellAll} back={back} another={() => { const r = newReport(i, found.kind, place.at, place.name, "m"); tellAll({ kind: "report", report: r, role: "Muhtar" }); go({ hazard, pick: i.id, edit: r.id }, true); }} />
    : <section className="pf__idle"><p>Bu bildirim artık listede değil.</p><button type="button" className="pbtn" onClick={back}>Geri dön</button></section>;
  return <Event key={i.id} info={info} place={place} incident={i} openEdit={(id) => go({ hazard, pick: i.id, edit: id })} send={tellAll} />;
}

function Event({ info, place, incident: i, openEdit, send }: { info: MapInfo; place: Place; incident: Incident; openEdit: (id: string) => void; send: (b: Entry) => void }) {
  const [ask, setAsk] = useState(false);   // "Sorun kalmadı" soruldu
  const warned = i.shore?.state === "warning", low = inWarning(i, place), coming = i.units.filter((u) => active(u) && u.place === place.name && u.state !== "asked");
  const own = mineOf(i, place), bad = own.filter((r) => r.kind !== "ok"), fine = own.find((r) => r.kind === "ok"), fire = i.hazard === "wildfire" ? fireAt(info, i, place.at) : null;
  const area = isListed(place.district) && i.hazard === "earthquake" ? nearestArea(low ? OFFICIAL.filter((a) => a.coast === "high") : warned ? OFFICIAL.filter((a) => a.coast !== "low") : OFFICIAL, place.at) : null;
  const shut = (r: (typeof own)[number]) => send({ kind: "report", report: { id: r.id, at: r.at, place: r.place, kind: r.kind, open: false }, role: "Muhtar" }), okId = placeId(place.at);
  const tell = (k: ReportKind) => { if (fine) shut(fine); send({ kind: "report", report: newReport(i, k, place.at, place.name, "m"), role: "Muhtar" }); };
  const allFine = () => { for (const r of bad) if (r.id !== okId) shut(r); send({ kind: "report", report: { id: okId, at: place.at, place: place.name, kind: "ok", open: true }, role: "Muhtar" }); setAsk(false); };
  return <div className="pf__hood"><section className="pf__job"><p>{TITLE[i.hazard]}{i.quake && `, ${magText(i.quake)}`}, {clock(i.started_at)}</p>
      <h1>{fire ? `Yangın ${shortKm(fire.km)} uzakta` : bad.length ? (bad.every((r) => r.told) ? "Bildiriminiz masada" : "Bildiriminiz gönderiliyor") : fine ? "Sorun yok dediniz" : "Ne görüyorsunuz?"}</h1>
      <p>{fire ? (fire.downwind ? "Rüzgâr yangını sizin yönünüze itiyor. Masanın aramasını bekleyin, telefonunuz açık kalsın." : "Telefonunuz açık kalsın, masa arayabilir.") : "Gördüğünüze dokunun, masaya hemen ulaşır. Ayrıntıyı sonra ekleyebilirsiniz."}</p></section>
    {low && <Shore />}
    <p className="pwarn">Can tehlikesi varsa önce 112'yi arayın.</p>
    {own.length > 0 && <ul className="pf__told">{own.map((r) => <ToldRow key={r.id} incident={i} report={r} role="Muhtar" send={send} openEdit={openEdit} />)}</ul>}
    <section>{(bad.length > 0 || fire || fine) && <h2>{bad.length ? "Başka ne var?" : "Ne görüyorsunuz?"}</h2>}<div className="pf__says">{SEES[i.hazard].filter((k) => !bad.some((r) => r.kind === k)).map((k) => <button key={k} type="button" data-k={k} onClick={() => tell(k)}><MarkIcon k={k} /><b>{SAY[k]}</b></button>)}
      {!fine && <button type="button" data-k="ok" onClick={() => (bad.length ? setAsk(true) : allFine())}><MarkIcon k="ok" /><b>{bad.length ? "Sorun kalmadı" : "Sorun yok"}</b></button>}</div></section>
    {ask && bad.length > 0 && <div className="pf__asked" role="alertdialog" aria-label="Sorun kalmadı"><p><b>{bad.length} bildiriminiz listeden kalksın mı?</b></p><div className="pf__two"><button type="button" className="pbtn" onClick={() => setAsk(false)}>Vazgeç</button><button type="button" className="pbtn pbtn--main" onClick={allFine}>Evet, sorun kalmadı</button></div></div>}
    {coming.length > 0 && <p className="pf__state" data-state="onscene"><b>Mahalleniz için çalışan:</b> {coming.map((u) => `${unitName(u)} (${stateText(u).toLocaleLowerCase("tr")})`).join(", ")}</p>}
    <HoodState info={info} incident={i} place={place} send={send} />
    {area && <p><b>{low ? "Yüksekteki toplanma alanı" : "En yakın toplanma alanı"}:</b> {areaName(area.a)}, {shortKm(area.km)}</p>}</div>;
}
