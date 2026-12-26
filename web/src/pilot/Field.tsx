// Saha ekranı (/saha): telefonda tek elle kullanılır. Ekip kendi işini görür ve durumunu yazar; muhtar mahallesini bildirir. Konum ve kişi bilgisi alınmaz.
import type { Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, clock, loadInfo, nearby, phoneApi, roadNames, shortKm, teamApi, type Entry, type HelpNeed, type Incident, type LonLat, type MapInfo, type ReportKind } from "./data";
import { onCoast } from "./coast";
import { kmBearing } from "./geo";
import { MarkIcon } from "./marks";
import PilotMap from "./PilotMap";
import { KIND, magText, placeId } from "./quakeLogic";
import { OFFICIAL, areaName, isListed, nearestArea } from "./readiness";
import { NEED, NEXT, STATE, active, dutiesOf, typeOf, type Team, type Unit } from "./units";
import "./pilot.css";
import "./field.css";

const SEES: Record<Incident["hazard"], ReportKind[]> = { wildfire: [], earthquake: ["collapse", "fire"], flood: ["flooded", "trapped", "landslide"] };
const SAY: Record<ReportKind, string> = { ...KIND, trapped: "Mahsur kalan var", flooded: "Su bastı", ok: "Sorun yok" };
/** Göreve giderken bilinmesi gerekenler: görev listesindeki uyarılarla aynı. */
const CARE: Record<Incident["hazard"], string> = { earthquake: "Hasarlı binaya girmeyin, artçı deprem olabilir.", flood: "Su altındaki yola ve dere geçişine girmeyin.", wildfire: "Yangın amirinin talimatına uyun, duman yönünde durmayın." };
const STEP: Record<string, string> = { ready: "Yola çıktım", enroute: "Vardım", onscene: "İşim bitti" };
const NONE: never[] = [], NO_KEYS = new Set<never>(), nop = () => {};

interface Waiting { id: number; body: Entry }
/** Gönderilemeyen kayıt telefonda bekler, bağlantı gelince sırayla gönderilir. */
function useOutbox(onSaved: (i: Incident) => void) {
  const KEY = "saha-bekleyen", [list, setList] = useState<Waiting[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } });
  const [note, setNote] = useState<string | null>(null), going = useRef(false), box = useRef(list), saved = useRef(onSaved);
  saved.current = onSaved;
  const put = (l: Waiting[]) => { box.current = l; setList(l); try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* depolama kapalıysa yalnız bellekte bekler */ } };
  const flush = useCallback(async () => {
    if (going.current) return;
    going.current = true;
    try {
      while (box.current.length) {
        const w = box.current[0];
        try { saved.current(await api.add(w.id, w.body)); }
        catch (e) {
          if (!/: 4(?!01|29)\d\d$/.test(String((e as Error).message))) return;   // bağlantı yok, sunucu hatası ya da PIN gerekiyor: beklesin
          setNote("Masa bu kaydı almadı: görev değişmiş, bitmiş ya da tatbikat duraklatılmış olabilir.");
        }
        put(box.current.slice(1));
      }
    } finally { going.current = false; }
  }, []);
  useEffect(() => { void flush(); const t = setInterval(() => void flush(), 4000); addEventListener("online", flush); return () => { clearInterval(t); removeEventListener("online", flush); }; }, [flush]);
  return { waiting: list.length, note, send: (w: Waiting) => { setNote(null); put([...box.current, w]); void flush(); } };
}

type Me = { team: number } | { at: LonLat } | null;
function readMe(): Me {
  const q = new URLSearchParams(location.search), t = Number(q.get("ekip")), at = (q.get("yer") ?? "").split(",").map(Number);
  return t > 0 ? { team: t } : at.length === 2 && at.every((v) => v > 0) ? { at: at as LonLat } : null;
}

export default function Field() {
  const [info, setInfo] = useState<MapInfo | null>(null), [teams, setTeams] = useState<Team[]>([]), [incidents, setIncidents] = useState<Incident[]>([]);
  const [me, setMe] = useState<Me>(readMe), [state, setState] = useState<"load" | "ok" | "lost" | "pin">("load");
  const load = useCallback(() => Promise.all([api.list(), teamApi.list()]).then(([l, t]) => { setIncidents((v) => (JSON.stringify(v) === JSON.stringify(l) ? v : l)); setTeams((v) => (JSON.stringify(v) === JSON.stringify(t) ? v : t)); setState("ok"); }).catch((e) => setState((s) => (/: 401$/.test(String(e.message)) ? "pin" : s === "load" || s === "pin" ? s : "lost"))), []);
  useEffect(() => { loadInfo().then(setInfo).catch(nop); void load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);
  const out = useOutbox((r) => setIncidents((v) => v.map((i) => (i.id === r.id ? r : i))));
  const choose = (m: Me) => { setMe(m); history.replaceState(null, "", m == null ? "/saha" : "team" in m ? `/saha?ekip=${m.team}` : `/saha?yer=${m.at.join()}`); scrollTo({ top: 0 }); };
  const open = useMemo(() => incidents.filter((i) => !i.closed), [incidents]), duties = useMemo(() => dutiesOf(open), [open]);
  const team = me && "team" in me ? teams.find((t) => t.id === me.team) ?? null : null, place = me && "at" in me && info ? info.places.find((p) => p[2] === me.at[0] && p[3] === me.at[1]) ?? null : null;
  const duty = team && duties.get(team.id), job = duty && open.find((i) => i.id === duty.incident);
  return <div className="pilot pfield2" data-mode={open.length ? "drill" : "none"}>
    <header className="pf__top"><div><strong>{team ? team.name : place ? `${place[0]} muhtarlığı` : "72 Saat saha"}</strong>{me && state !== "pin" && <button type="button" className="plink" onClick={() => choose(null)}>Değiştir</button>}</div>{open.length > 0 ? <span className="pmode">TATBİKAT</span> : <span className="pproto">Prototip</span>}</header>
    {state === "lost" && <p className="pwarn" role="alert">Masaya ulaşılamıyor. Görünen bilgi eski olabilir, yazdıklarınız bağlantı gelince gönderilir.</p>}
    {out.waiting > 0 && state !== "ok" && <p className="pwarn" role="status">{out.waiting} kayıt gönderilmeyi bekliyor.</p>}
    {out.note && <p className="pwarn" role="alert">{out.note}</p>}
    <main>{state === "pin" ? <Pin onIn={() => { setState("load"); void load(); }} /> : !info || state === "load" ? <p>Yükleniyor…</p>
      : team && duty && job ? <Job key={`${job.id}-${duty.unit.id}`} info={info} team={team} unit={duty.unit} incident={job} sending={out.waiting > 0} send={(body) => out.send({ id: job.id, body })} />
      : team ? <section className="pf__idle"><h1>Şu an göreviniz yok</h1><p>Bu sayfayı açık tutun. Masa görev verince burada görünür.</p><p className="pnote">Beklediğiniz yer: {team.place}</p></section>
      : place ? <Hood info={info} place={{ name: place[0], at: [place[2], place[3]], district: place[4] }} incidents={open} sending={out.waiting > 0} send={(id, body) => out.send({ id, body })} />
      : <Who info={info} teams={teams} busy={new Set(duties.keys())} choose={choose} />}</main>
  </div>;
}

/** Telefonla girişte masadaki altı haneli PIN istenir. */
function Pin({ onIn }: { onIn: () => void }) {
  const [pin, setPin] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const enter = async () => {
    setBusy(true); setError(null);
    try { await phoneApi.login(pin); onIn(); }
    catch (e) { const m = String((e as Error).message); setPin(""); setError(/: 403$/.test(m) ? "PIN yanlış. Masadaki PIN'e yeniden bakın." : /: 429$/.test(m) ? "Çok fazla deneme oldu. Bir dakika bekleyip yeniden deneyin." : "Masaya ulaşılamadı. Telefon girişi kapatılmış olabilir."); setBusy(false); }
  };
  return <form className="pf__pin" onSubmit={(e) => { e.preventDefault(); void enter(); }}><h1><label htmlFor="pin">Masadaki PIN'i yazın</label></h1>
    <input id="pin" inputMode="numeric" autoComplete="off" autoFocus maxLength={6} value={pin} aria-describedby={error ? "pin-e" : undefined} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} />
    {error && <p id="pin-e" className="perr" role="alert">{error}</p>}
    <button className="pbtn pbtn--main" disabled={busy || pin.length < 6}>{busy ? "Bakılıyor…" : "Gir"}</button></form>;
}

function Who({ info, teams, busy, choose }: { info: MapInfo; teams: Team[]; busy: Set<number>; choose: (m: Me) => void }) {
  const [tab, setTab] = useState<"team" | "head">("team"), [district, setDistrict] = useState("Fethiye");
  const list = [...teams].sort((a, b) => Number(busy.has(b.id)) - Number(busy.has(a.id)) || a.id - b.id);
  return <section className="pf__who"><h1>Siz kimsiniz?</h1>
    <div className="pseg3 pseg3--two" role="group" aria-label="Görev türü"><button type="button" aria-pressed={tab === "team"} onClick={() => setTab("team")}>Belediye ekibi</button><button type="button" aria-pressed={tab === "head"} onClick={() => setTab("head")}>Muhtar</button></div>
    {tab === "team" ? <ul>{list.map((t) => <li key={t.id}><button type="button" onClick={() => choose({ team: t.id })}><b>{t.name}</b><span>{typeOf(t.type).label}, {t.place}</span>{busy.has(t.id) && <em>görevi var</em>}</button></li>)}</ul>
      : <><label className="pfield">İlçe<select value={district} onChange={(e) => setDistrict(e.target.value)}>{info.districts.map((d) => d.name).sort((a, b) => a.localeCompare(b, "tr")).map((d) => <option key={d}>{d}</option>)}</select></label>
        <ul>{info.places.filter((p) => p[4] === district && p[5] != null).sort((a, b) => a[0].localeCompare(b[0], "tr")).map((p) => <li key={`${p[2]},${p[3]}`}><button type="button" onClick={() => choose({ at: [p[2], p[3]] })}><b>{p[0]}</b></button></li>)}</ul></>}
  </section>;
}

/** Yer adının konumu: bildirimin yeri, yoksa aynı adlı yerleşimin olaya en yakını. */
function siteOf(info: MapInfo, i: Incident, name: string): { at: LonLat; hood: boolean } | null {
  const r = i.reports.find((x) => x.place === name), c: LonLat = [i.lon, i.lat];
  const p = info.places.filter((x) => x[0] === name && (!i.district || x[4] === i.district)).sort((a, b) => kmBearing(c, [a[2], a[3]]).km - kmBearing(c, [b[2], b[3]]).km)[0];
  return p ? { at: [p[2], p[3]], hood: true } : r ? { at: r.at, hood: false } : null;
}
/** Bildirimin kimliği: yerleşimin durumu tek kayıttır; başka türden ikinci bildirim ayrı işaret olur. */
function reportOf(i: Incident, name: string, site: { at: LonLat; hood: boolean }, kind: ReportKind): Entry & { kind: "report" } {
  const own = placeId(site.at), had = i.reports.find((r) => r.id === own), slot = site.hood && (kind === "ok" || !had || had.kind === "unreached" || had.kind === "ok" || had.kind === kind);
  return { kind: "report", report: { id: slot ? own : `f-${kind}-${own.slice(2)}`, at: site.at, place: name, kind, open: true } };
}

function Says({ kinds, incident, name, site, role, sending, send }: { kinds: ReportKind[]; incident: Incident; name: string; site: { at: LonLat; hood: boolean }; role: string; sending: boolean; send: (b: Entry) => void }) {
  const here = incident.reports.filter((r) => r.place === name), told = (k: ReportKind) => here.find((r) => r.kind === k);
  return <div className="pf__says">{kinds.map((k) => { const r = told(k); return <button key={k} type="button" data-k={k} aria-pressed={!!r} disabled={sending || !!r} onClick={() => send({ ...reportOf(incident, name, site, k), role })}><MarkIcon k={k} /><b>{SAY[k]}</b>{r && <small>masada</small>}</button>; })}</div>;
}

function Job({ info, team, unit: u, incident: i, sending, send }: { info: MapInfo; team: Team; unit: Unit; incident: Incident; sending: boolean; send: (b: Entry) => void }) {
  const role = typeOf(u.type).owner, next = NEXT[u.state], site = useMemo(() => siteOf(info, i, u.place), [info, i, u.place]), [map, setMap] = useState<MlMap | null>(null);
  const why = i.reports.filter((r) => r.place === u.place && r.kind !== "ok"), task = u.task ? i.plan?.items?.find((t) => t.id === u.task)?.title : null, shore = !!site && i.shore?.state === "warning" && onCoast(site.at);
  const asked = i.help.find((h) => h.id === u.id), closed = i.roads.filter((r) => r.closed), way = site && kmBearing([team.lon, team.lat], site.at);
  const { at: _, ...rest } = u, pin = useMemo(() => site && { name: u.place, at: site.at }, [site, u.place]);
  const shock = useMemo(() => ({ at: null, label: "", rings: NONE, reports: i.reports.filter((r) => r.kind !== "ok"), roads: i.roads }), [i]);
  const at = site?.at.join();
  useEffect(() => { if (!map) return; const a = map.getContainer().querySelector(".maplibregl-ctrl-attrib"); a?.classList.remove("maplibregl-compact-show"); a?.removeAttribute("open");  // kaynaklar (i) düğmesinde
    if (site) map.jumpTo({ center: site.at, zoom: 12.5 }); }, [map, at]); // eslint-disable-line react-hooks/exhaustive-deps
  // yeni görev: telefon destekliyorsa kısa titreşim
  useEffect(() => { navigator.vibrate?.(200); }, []);
  return <><section className="pf__job"><p>{u.state === "ready" ? "Yeni göreviniz" : "Göreviniz"}{u.at && `, ${clock(u.at)}`}</p><h1>{u.place}</h1>
      <p className="pf__why">{why.length > 0 ? why.map((r) => (r.kind === "unreached" ? "Telefonla ulaşılamıyor, gidip bakın" : SAY[r.kind])).join(", ") : task ?? "Masadan bilgi alın"}</p>
      {why.length > 0 && task && <p>{task}</p>}
      <p className="pf__state" data-state={u.state}>{STATE[u.state]}{way && way.km > 0.5 && u.state !== "onscene" ? `. ${team.place} yerinden kuş uçuşu ${shortKm(way.km)}` : ""}</p></section>
    {shore && <p className="pf__stop" role="alert"><b>Tsunami uyarısı sürüyor.</b> Alçak kıyıya girmeyin, yüksekte bekleyin. Oradaysanız hemen yükseğe çıkın.</p>}
    <p className="pwarn">{CARE[i.hazard]}{closed.length > 0 && <span><b>Kapalı yol:</b> {roadNames(closed).join(", ")}</span>}</p>
    {pin && <div className="pf__map"><PilotMap theme="light" info={info} focus={null} sat={false} showLand shade low={false} ground={false} coast={shore} holes={false} facilities={NO_KEYS} fire={null} others={NONE} ahead={NONE} relief={false} exits={null} route={null} own={NONE} shock={shock} areas={NONE} pin={pin} wet={null} lasso={false} onLasso={nop} draft={NONE} onRing={nop} onPick={nop} onReady={setMap} /></div>}
    {site && SEES[i.hazard].length > 0 && <section><h2>Orada ne görüyorsunuz?</h2><Says kinds={[...SEES[i.hazard], "ok"]} incident={i} name={u.place} site={site} role={role} sending={sending} send={send} /></section>}
    <section><h2>Destek gerekiyor mu?</h2>
      {asked ? <div className="pf__asked"><p><b>Masadan istendi: {NEED[asked.need]}</b>{asked.at && `, ${clock(asked.at)}`}</p><button type="button" className="pbtn" disabled={sending} onClick={() => send({ kind: "help", help: { id: u.id, need: asked.need, open: false }, role })}>Gerek kalmadı</button></div>
        : <div className="pf__help">{(Object.keys(NEED) as HelpNeed[]).map((k) => <button key={k} type="button" className="pbtn" disabled={sending} onClick={() => send({ kind: "help", help: { id: u.id, need: k, open: true }, role })}>{NEED[k]}</button>)}</div>}</section>
    {next && <div className="pf__go"><button type="button" className="pbtn pbtn--main" disabled={sending} onClick={() => send({ kind: "unit", unit: { ...rest, state: next[1] }, role })}>{sending ? "Gönderiliyor…" : STEP[u.state] ?? next[0]}</button></div>}</>;
}

function Hood({ info, place, incidents, sending, send }: { info: MapInfo; place: { name: string; at: LonLat; district: string | null }; incidents: Incident[]; sending: boolean; send: (id: number, b: Entry) => void }) {
  const mine = incidents.filter((i) => (i.hazard === "wildfire" ? nearby(info, i, i.wind, 15).some((n) => n.at.join() === place.at.join()) : i.district === place.district));
  if (!mine.length) return <section className="pf__idle"><h1>Mahalleniz için açık olay yok</h1><p>Bu sayfayı açık tutun. Olay açılınca ne istendiği burada görünür.</p><p>Acil durumda 112'yi arayın.</p></section>;
  return <>{mine.map((i) => {
    const warned = i.shore?.state === "warning", low = warned && onCoast(place.at), told = i.reports.some((r) => r.place === place.name && r.kind !== "unreached"), coming = i.units.filter((u) => active(u) && u.place === place.name);
    const area = isListed(place.district) && i.hazard === "earthquake" ? nearestArea(low ? OFFICIAL.filter((a) => a.coast === "high") : warned ? OFFICIAL.filter((a) => a.coast !== "low") : OFFICIAL, place.at) : null;
    const fire = i.hazard === "wildfire" ? nearby(info, i, i.wind, 15).find((n) => n.at.join() === place.at.join()) : null;
    return <div key={i.id} className="pf__hood"><section className="pf__job"><p>{i.hazard === "earthquake" ? `Deprem${i.quake ? `, ${magText(i.quake)}` : ""}` : i.hazard === "flood" ? "Sel ve heyelan" : "Orman yangını"}, {clock(i.started_at)}</p>
        <h1>{fire ? `Yangın ${shortKm(fire.km)} uzakta` : told ? "Bildiriminiz masada" : "Mahallenizin durumu nasıl?"}</h1>
        <p>{fire ? (fire.downwind ? "Rüzgâr yangını sizin yönünüze itiyor. Masanın aramasını bekleyin, telefonunuz açık kalsın." : "Telefonunuz açık kalsın, masa arayabilir.") : told ? "Durum değişirse yeniden bildirin." : "Gördüğünüze dokunun, masaya hemen ulaşır."}</p></section>
      {low && <p className="pf__stop" role="alert"><b>Tsunami uyarısı var.</b> Mahallenin alçak kıyıda kalan bölümü yürüyerek yükseğe çıksın. Uyarı resmen kalkmadan dönülmez.</p>}
      {!fire && <Says kinds={[...SEES[i.hazard], "ok"]} incident={i} name={place.name} site={{ at: place.at, hood: true }} role="Muhtar" sending={sending} send={(b) => send(i.id, b)} />}
      {area && <p><b>{low ? "Yüksekteki toplanma alanı" : "En yakın toplanma alanı"}:</b> {areaName(area.a)}, {shortKm(area.km)}</p>}
      {coming.length > 0 && <p><b>Mahallenize gelen:</b> {coming.map((u) => `${u.name ?? typeOf(u.type).label} (${STATE[u.state].toLocaleLowerCase("tr")})`).join(", ")}</p>}
      <p className="pwarn">Can tehlikesi varsa önce 112'yi arayın.</p></div>;
  })}</>;
}
