// Haritada işaretleme: haritanın altında sabit düğme çubuğu, basılı tutunca (farede sağ tık) açılan menü, işarete dokununca açılan kart.
import type { ReactNode } from "react";
import { clock, type Incident, type LonLat, type Report, type Road } from "./data";
import { MarkIcon, type MarkKey } from "./marks";
import { KIND, factsOf } from "./quakeLogic";
import { sendOf, type Send } from "./alerts";

export type Mark = "collapse" | "fire" | "flooded" | "landslide" | "trapped";
export type MapTool = Mark | "road" | "ring" | "hood" | "wet";
/** Olay türüne göre işaretler, en sık gereken önce. "hood" ve "wet": su basan mahalle ve çizilen su alanı. */
export const TOOLS: Record<Incident["hazard"], [MapTool, MarkKey | "ring", string][]> = {
  earthquake: [["collapse", "collapse", "Yıkık bina"], ["trapped", "trapped", "Mahsur kalan"], ["fire", "fire", "Yangın"], ["road", "road", "Kapalı yol"]],
  flood: [["hood", "flooded", "Su basan mahalle"], ["wet", "flooded", "Su alanı çiz"], ["trapped", "trapped", "Mahsur kalan"], ["landslide", "landslide", "Heyelan"], ["road", "road", "Kapalı yol"]],
  wildfire: [["ring", "ring", "Yangın sınırı"], ["fire", "fire", "Yeni yangın yeri"], ["trapped", "trapped", "Mahsur kalan"], ["road", "road", "Kapalı yol"]],
};
const Icon = ({ k }: { k: MarkKey | "ring" }) => (k === "ring" ? <svg className="pmk" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9 12 4l7 5-1 8-7 3-6-4Z" fill="none" stroke="#c2410c" strokeWidth="2.600" strokeLinejoin="round" /></svg> : <MarkIcon k={k} />);

/** `locked`: yarım çizim varken başka işe geçilmez, çizim kaybolmasın. */
export function MarkBar({ hazard, tool, busy, locked, start }: { hazard: Incident["hazard"]; tool: string | null; busy: boolean; locked: boolean; start: (t: MapTool | null) => void }) {
  return <div className="pbar" role="toolbar" aria-label="Haritada işaretle">{TOOLS[hazard].map(([t, k, label]) => <button key={t} type="button" aria-pressed={tool === t} disabled={busy || (locked && tool !== t)} onClick={() => start(tool === t ? null : t)}><Icon k={k} />{label}</button>)}</div>;
}

export type PopAt = { x: number; y: number; w: number; h: number };
/** Haritadaki noktanın yanında duran küçük kutu; kenara sığmıyorsa içeri kayar. */
export function Pop({ at: { x, y, w, h }, label, close, children }: { at: PopAt; label: string; close: () => void; children: ReactNode }) {
  const wide = Math.min(320, w - 16), left = Math.max(8, Math.min(x - wide / 2, w - wide - 8)), up = y > h / 2;
  return <div className="ppop" role="dialog" aria-label={label} style={{ left, width: wide, ...(up ? { bottom: h - y + 18, maxHeight: y - 30 } : { top: y + 18, maxHeight: h - y - 30 }) }} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
    <button type="button" className="ppop__x" aria-label="Kapat" onClick={close}>×</button>{children}</div>;
}

/** "Burada ne var?": seçilen işaret doğrudan bu noktaya konur. */
export function HereMenu({ at, choices, close }: { at: PopAt; choices: [MarkKey, string, () => void][]; close: () => void }) {
  return <Pop at={at} label="Burada ne var?" close={close}><h2>Burada ne var?</h2><div className="ppop__list">{choices.map(([k, label, go], n) => <button key={label} type="button" autoFocus={!n} onClick={go}><MarkIcon k={k} />{label}</button>)}</div></Pop>;
}

export const roadSend = (r: Road): Send => ({ name: r.name ?? "Adsız yol", at: r.at, own: ["loader", "patrol"], ext: ["traffic"], text: "Kapalı yol" });
/** Dokunulan işaretin kartı; üst üste duranların hepsi sıralanır. */
export function MarkCard({ at, reports, roads, incident: i, busy, send, remove, reopen, onFire, close }: { at: PopAt; reports: Report[]; roads: Road[]; incident: Incident; busy: boolean; send: (s: Send) => void; remove: (r: Report) => void; reopen: (r: Road) => void; onFire: ((r: Report) => void) | null; close: () => void }) {
  const jobs = (place: string) => i.units.filter((u) => u.place === place && u.state !== "cancelled").map((u) => u.owner);
  const acts = (s: Send | null, off: string, drop: () => void, more?: ReactNode) => !i.closed && <div className="ppop__act">{s && <button type="button" className="pbtn pbtn--s pbtn--main" onClick={() => send(s)}>Birime ilet</button>}{more}<button type="button" className="plink" disabled={busy} onClick={drop}>{off}</button></div>;
  const told = (l: string[]) => l.length > 0 && <span className="pok">İletildi: {[...new Set(l)].join(", ")}</span>;
  return <Pop at={at} label="Haritadaki işaret" close={close}><ul className="ppop__marks">
    {reports.map((r) => <li key={r.id}><MarkIcon k={r.kind} /><div><b>{r.ring ? "Su alanı" : KIND[r.kind]}</b><span>{r.place}{r.told && `, ${clock(r.told)}`}{r.role && r.role !== "Nöbetçi görevli" && `, ${r.role}`}</span>{factsOf(r) && <span>{factsOf(r)}</span>}{r.note && <q>{r.note}</q>}{told(jobs(r.place))}
      {acts(sendOf(r), "Kaldır", () => remove(r), r.kind === "fire" && onFire && <button type="button" className="plink" onClick={() => onFire(r)}>Orman yangını olarak aç</button>)}</div></li>)}
    {roads.map((r) => <li key={r.id}><MarkIcon k="road" /><div><b>Kapalı yol</b><span>{r.name ?? "adsız yol"}</span>{told(jobs(r.name ?? "Adsız yol"))}{acts(roadSend(r), "Yeniden aç", () => reopen(r))}</div></li>)}</ul></Pop>;
}
/** Haritadaki noktalardan dokunulana yakın olanlar (piksel). */
export const closeTo = <T extends { at: LonLat }>(l: T[], px: (p: LonLat) => { x: number; y: number }, x: number, y: number, r: number) => l.map((v) => ({ v, d: Math.hypot(px(v.at).x - x, px(v.at).y - y) })).filter((v) => v.d <= r).sort((a, b) => a.d - b.d).map((v) => v.v);
