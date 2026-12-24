// Muğla pilotu: aynı olay ve aynı parçalarla iki ekran düzeni (?duzen=a | b).
import type { Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useState } from "react";
import "./pilot.css";
import {
  DIR_FROM, DIR_TO, DUTIES, FACILITIES, TIME_MODE, describe, dirName, downwind, hourRange, kmBearing, loadPilot, missing, num, people, placeList, proposeTasks,
  type ExampleFire, type FacilityKey, type FirePlace, type LonLat, type MapInfo, type Task,
} from "./data";
import PilotMap, { START } from "./PilotMap";
import { LAND, COLORS, ORDER_NAMES, RINGS_KM, fireBounds, type Theme } from "./style";

type Mode = "drill" | "real";
type Layout = "a" | "b";
interface Incident { point: LonLat; startedAt: string; mode: Mode }
interface Item extends Task { state: "open" | "ok" | "off"; edited: boolean }
type Phase = "idle" | "placing" | "confirm" | "active";

const q = () => new URLSearchParams(location.search);
const clock = (d: Date) => d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** Bilginin nereden geldiği: her biri farklı işaret ve çizgi, yalnız renge dayanmaz. */
function Src({ k }: { k: "measured" | "forecast" | "manual" | "example" }) {
  const t = { measured: ["●", "ölçüm"], forecast: ["◌", "tahmin"], manual: ["✎", "elle girildi"], example: ["◇", "örnek"] }[k];
  return <span className={`src src--${k}`}><span aria-hidden="true">{t[0]}</span> {t[1]}</span>;
}

export default function Pilot() {
  const [data, setData] = useState<{ info: MapInfo; fire: ExampleFire } | null>(null);
  const [error, setError] = useState(false);
  const [layout, setLayout] = useState<Layout>(q().get("duzen") === "b" ? "b" : "a");
  const [theme, setTheme] = useState<Theme>(q().get("tema") === "koyu" ? "dark" : "light");
  const [phase, setPhase] = useState<Phase>("idle");
  const [incident, setIncident] = useState<Incident | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [approved, setApproved] = useState<string | null>(null);
  const [step, setStep] = useState(2);
  const [sat, setSat] = useState(false);
  const [showLand, setLand] = useState(true);
  const [shade, setShade] = useState(true);
  const [facilities, setFacilities] = useState<Set<FacilityKey>>(new Set());
  const [map, setMap] = useState<MlMap | null>(null);
  const [shot, setShot] = useState<string | null>(null);

  useEffect(() => { loadPilot().then(setData).catch(() => setError(true)); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    const u = q();
    u.set("duzen", layout); u.set("tema", theme === "dark" ? "koyu" : "acik");
    history.replaceState(null, "", `?${u}`);
  }, [layout, theme]);

  const active = phase === "active" && incident && data;
  const onPick = useCallback((p: LonLat) => {
    if (phase !== "placing" || !data) return;
    const d = kmBearing(data.fire.ignition, p).km;
    if (d > 2.5) {  // hesap motoru yok: örnek yangın başka yere taşınıp gerçekmiş gibi gösterilmez
      setHint("Bu denemede yalnız Kayaköy yakınındaki örnek yangın hazır. Kayaköy'ün hemen güneybatısına dokunun.");
      map?.easeTo({ center: data.fire.ignition, zoom: 13, duration: 500 });
      return;
    }
    setHint(null);
    setIncident({ point: data.fire.ignition, startedAt: localInput(new Date()), mode: "drill" });
    setPhase("confirm");
  }, [phase, data, map]);

  const start = () => {
    if (!data) return;
    setItems(proposeTasks(data.fire).map((t) => ({ ...t, state: "open", edited: false })));
    setApproved(null);
    setPhase("active");
  };
  // düzen değişince harita yeniden kurulur; olay yine ekrana sığdırılır
  useEffect(() => {
    if (phase !== "active" || !map || !data) return;
    map.fitBounds(fireBounds(data.fire), { padding: { top: 56, right: 48, bottom: 72, left: 24 }, duration: 700 });
    // kaynak satırı başlangıçta açık görünür; olay sırasında (i) düğmesine toplanır
    const a = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
    a?.classList.remove("maplibregl-compact-show"); a?.removeAttribute("open");
  }, [phase, map, data]);
  const reset = () => { setPhase("idle"); setIncident(null); setItems([]); setApproved(null); setHint(null); map?.easeTo({ ...START, duration: 500 }); };
  const edit = (id: string, patch: Partial<Item>) => { setItems((v) => v.map((t) => (t.id === id ? { ...t, ...patch } : t))); setApproved(null); };
  const approve = () => { setItems((v) => v.map((t) => (t.state === "open" ? { ...t, state: "ok" } : t))); setApproved(clock(new Date())); };
  // çıktı her zaman açık temayla basılır: koyu harita kâğıtta okunmaz
  const print = () => {
    if (!map) return;
    const back = theme;
    setTheme("light");
    const go = () => { setShot(map.getCanvas().toDataURL("image/jpeg", 0.85)); setTimeout(() => { window.print(); setTheme(back); }, 150); };
    let done = false;
    const once = () => { if (!done) { done = true; go(); } };
    const ready = () => { if (map.getContainer().dataset.land === "light") { map.once("idle", once); map.triggerRepaint(); } else if (!done) setTimeout(ready, 100); };
    setTimeout(ready, 50);
    setTimeout(once, 6000);  // harita karoları gelmezse çıktı yine alınır
  };

  if (error) return <main className="pmsg"><p>Harita verisi yüklenemedi. Sayfayı yenileyin; sürerse sunucunun açık olduğunu kontrol edin.</p></main>;
  if (!data) return <main className="pmsg"><p>Harita yükleniyor…</p></main>;
  const { info, fire } = data;
  const where = incident ? describe(info, incident.point) : null;
  const mapNode = (
    <div className={phase === "placing" ? "pmapwrap pmapwrap--placing" : "pmapwrap"}>
      <PilotMap theme={theme} info={info} sat={sat} showLand={showLand} shade={shade} facilities={facilities} fire={active ? fire : null} step={step}
        mode={TIME_MODE} point={incident?.point ?? null} onPick={onPick} onReady={setMap} />
      <Layers info={info} sat={sat} setSat={setSat} showLand={showLand} setLand={setLand} shade={shade} setShade={setShade} facilities={facilities} setFacilities={setFacilities} theme={theme} />
      {phase === "placing" && <div className="pplace" role="status">
        <p><strong>Yangının yerine dokunun.</strong> {hint ?? "Kesin yer bilinmiyorsa yaklaşık yer yeterli."}</p>
        <button className="pbtn" onClick={reset}>Vazgeç</button>
      </div>}
      {active && <Steps fire={fire} step={step} setStep={setStep} theme={theme} />}
    </div>
  );
  const tasksProps = { items, edit, approve, approved, print };

  return (
    <div className="pilot" data-layout={layout} data-mode={active ? incident.mode : "none"} data-phase={phase}>
      <header className="ptop">
        <div className="ptop__name"><strong>72 Saat</strong><span>Fethiye</span></div>
        {active && <p className="pmode">{incident.mode === "drill" ? "TATBİKAT: gerçek olay değil" : "OLAY"}</p>}
        <p className="pproto">Prototip, operasyonel kullanım için değildir</p>
        <div className="ptop__end">
          <span className="pseg" role="group" aria-label="Ekran düzeni">
            {(["a", "b"] as const).map((v) => <button key={v} aria-pressed={layout === v} onClick={() => setLayout(v)}>Düzen {v.toUpperCase()}</button>)}
          </span>
          <button className="pbtn pbtn--quiet" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "Açık tema" : "Koyu tema"}</button>
          <a className="pbtn pbtn--quiet" href="/dogrulama">Doğrulama</a>
        </div>
      </header>

      {layout === "a" ? <div className="pa">
        {mapNode}
        <aside className="pside">
          {active ? <>
            <Summary fire={fire} where={where!} incident={incident} />
            <Tasks {...tasksProps} />
            <Places fire={fire} />
            <Technical fire={fire} info={info} />
            <button className="pbtn" onClick={reset}>Olayı kapat</button>
          </> : <Idle placing={phase === "placing"} onStart={() => setPhase("placing")} info={info} />}
        </aside>
      </div> : <div className="pb">
        {active ? <Strip fire={fire} where={where!} incident={incident} /> : <div className="pb__idle"><Idle placing={phase === "placing"} onStart={() => setPhase("placing")} info={info} /></div>}
        {active && <Tasks {...tasksProps} cards />}
        {mapNode}
        {active && <details className="pdrawer"><summary>Ayrıntılar: yakındaki yerleşimler, kaynaklar</summary>
          <div><Places fire={fire} /><Technical fire={fire} info={info} /><button className="pbtn" onClick={reset}>Olayı kapat</button></div></details>}
      </div>}

      {phase === "confirm" && incident && where && <Confirm where={where} incident={incident} setIncident={setIncident} onStart={start} onCancel={reset} />}
      {active && <Sheet fire={fire} where={where!} incident={incident} items={items} approved={approved} shot={shot} sat={sat} />}
    </div>
  );
}

type Where = ReturnType<typeof describe>;
const POSS: Record<string, string> = {
  kuzey: "kuzeyinde", kuzeydoğu: "kuzeydoğusunda", doğu: "doğusunda", güneydoğu: "güneydoğusunda",
  güney: "güneyinde", güneybatı: "güneybatısında", batı: "batısında", kuzeybatı: "kuzeybatısında",
};
const whereText = (w: Where) => (w.km < 0.3 ? `${w.name} içinde` : `${w.name} merkezinin ${num(w.km)} km ${POSS[w.dir]}`);

function Idle({ placing, onStart, info }: { placing: boolean; onStart: () => void; info: MapInfo }) {
  return <section className="pidle">
    <h1>Açık olay yok</h1>
    <p>Yangın ihbarı geldiyse yerini haritada işaretleyin. Durum özeti ve belediyenin yapabileceği ilk işler hazırlanır.</p>
    <button className="pbtn pbtn--main" disabled={placing} onClick={onStart}>{placing ? "Haritada yeri seçin" : "Yangın bildir"}</button>
    <details><summary>Eksik veriler ({missing(info).length})</summary><ul>{missing(info).map((m) => <li key={m}>{m}</li>)}</ul></details>
  </section>;
}

function Confirm({ where, incident, setIncident, onStart, onCancel }: { where: Where; incident: Incident; setIncident: (i: Incident) => void; onStart: () => void; onCancel: () => void }) {
  return <div className="pdialog" role="dialog" aria-modal="true" aria-labelledby="cf-h" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
    <form onSubmit={(e) => { e.preventDefault(); onStart(); }}>
      <h2 id="cf-h">Yangın {whereText(where)}</h2>
      <label className="pfield">Ne zaman başladı?<input type="datetime-local" required value={incident.startedAt} onChange={(e) => setIncident({ ...incident, startedAt: e.target.value })} /></label>
      <fieldset><legend>Bu gerçek bir olay mı?</legend>
        <label className="pradio"><input type="radio" name="mode" autoFocus checked={incident.mode === "drill"} onChange={() => setIncident({ ...incident, mode: "drill" })} />Hayır, tatbikat</label>
        <label className="pradio"><input type="radio" name="mode" checked={incident.mode === "real"} onChange={() => setIncident({ ...incident, mode: "real" })} />Evet, gerçek olay</label>
      </fieldset>
      {incident.mode === "real" && <p className="pwarn">Bu prototip gerçek olayda kullanılamaz: gösterilen yangın örnek veridir. Gerçek yangında 112'yi arayın.</p>}
      <div className="pdialog__end"><button type="button" className="pbtn" onClick={onCancel}>Vazgeç</button><button className="pbtn pbtn--main">Yangını başlat</button></div>
    </form>
  </div>;
}

const first = (f: ExampleFire) => placeList(f)[0];
const windTo = (f: ExampleFire) => DIR_TO[dirName(f.wind.to_deg)];
const title = (f: ExampleFire) => `Rüzgâr yangını ${windTo(f)} itiyor, en yakın yerleşim ${first(f).name}`;
const NOTE: Record<string, string> = {
  order: "Varış saati gösterilmiyor: saat tahmini güvenilirlik sınavını geçmedi. Sıra ve yön gösteriliyor.",
  distance: "Varış saati ve sırası gösterilmiyor: tahmin, geçmiş yangınlarda yeterince tutmadı. Yalnız rüzgâr yönü ve mesafe gösteriliyor. Yangın rüzgâra karşı da ilerleyebilir.",
};
const windFrom = (f: ExampleFire) => DIR_FROM[dirName(f.wind.to_deg + 180)];

function Summary({ fire, where, incident }: { fire: ExampleFire; where: Where; incident: Incident }) {
  const a = first(fire), next = placeList(fire).slice(1, 3).map((p) => p.name).join(" ve ");
  const ahead = placeList(fire).filter((p) => downwind(fire, p)).slice(0, 3).map((p) => p.name).join(", ");
  return <section className="psum" aria-labelledby="sum-h">
    <h1 id="sum-h">{title(fire)}</h1>
    <p className="psum__lead">Yangın {whereText(where)}, başlangıç saati {incident.startedAt.slice(11)}. {TIME_MODE === "range"
      ? <>{a.name} için tahmini varış: <strong>{hourRange(a)}</strong>.</> : TIME_MODE === "distance"
      ? <>Rüzgârın ittiği yönde: <strong>{ahead || "yakında yerleşim yok"}</strong>.</> : <>İlk etkilenecek yer <strong>{a.name}</strong>, sonra {next}.</>}</p>
    <dl className="pfacts">
      <div><dt>{a.name} çevresinde yaşayan</dt><dd>yaklaşık {people(a.population)} kişi</dd><Src k="forecast" /></div>
      <div><dt>Rüzgâr</dt><dd>{windFrom(fire)}, {num(fire.wind.kmh)} km/sa</dd><Src k="example" /></div>
    </dl>
    {NOTE[TIME_MODE] && <p className="pnote">{NOTE[TIME_MODE]}</p>}
  </section>;
}

function Strip({ fire, where, incident }: { fire: ExampleFire; where: Where; incident: Incident }) {
  const a = first(fire);
  return <section className="pstrip" aria-label="Durum özeti">
    <h1>{title(fire)}</h1>
    <dl>
      <div><dt>Yer</dt><dd>{whereText(where)}</dd><Src k="manual" /></div>
      <div><dt>{TIME_MODE === "range" ? `${a.name}, tahmini varış` : TIME_MODE === "order" ? "Etkilenme sırası" : "En yakın yerleşimler"}</dt><dd>{TIME_MODE === "range" ? hourRange(a)
        : placeList(fire).slice(0, 3).map((p) => (TIME_MODE === "distance" ? `${p.name} ${num(p.distance_km)} km` : p.name)).join(", ")}</dd>{TIME_MODE !== "distance" && <Src k="example" />}</div>
      {TIME_MODE === "distance" && <div><dt>Rüzgârın ittiği yönde</dt><dd>{placeList(fire).filter((p) => downwind(fire, p)).slice(0, 3).map((p) => p.name).join(", ") || "yakında yerleşim yok"}</dd></div>}
      <div><dt>{a.name} çevresinde yaşayan</dt><dd>yaklaşık {people(a.population)} kişi</dd><Src k="forecast" /></div>
      <div><dt>Rüzgâr</dt><dd>{windFrom(fire)}, {num(fire.wind.kmh)} km/sa</dd><Src k="example" /></div>
      <div><dt>Başlangıç</dt><dd>{incident.startedAt.slice(11)}</dd><Src k="manual" /></div>
    </dl>
  </section>;
}

function Tasks({ items, edit, approve, approved, print, cards }: { items: Item[]; edit: (id: string, p: Partial<Item>) => void; approve: () => void; approved: string | null; print: () => void; cards?: boolean }) {
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const shown = more ? items : items.slice(0, 3);
  const count = items.filter((t) => t.state !== "off").length;
  return <section className={cards ? "ptasks ptasks--cards" : "ptasks"} aria-labelledby="t-h">
    <div className="ptasks__head"><h2 id="t-h">Önerilen ilk işler</h2>
      {items.length > 3 && <button className="plink" onClick={() => setMore(!more)}>{more ? "Yalnız ilk 3" : `${items.length - 3} iş daha`}</button>}</div>
    <ol>{shown.map((t) => <li key={t.id} data-state={t.state}>
      {editing === t.id ? <form onSubmit={(e) => { e.preventDefault(); setEditing(null); }}>
        <label className="pfield">İş<textarea rows={2} autoFocus value={t.title} onChange={(e) => edit(t.id, { title: e.target.value, edited: true, state: "open" })} /></label>
        <label className="pfield">Kim yapacak<select value={t.who} onChange={(e) => edit(t.id, { who: e.target.value, edited: true, state: "open" })}>{DUTIES.map((d) => <option key={d}>{d}</option>)}</select></label>
        <button className="pbtn">Tamam</button>
      </form> : <>
        <p className="ptask__title">{t.title}</p>
        <p className="ptask__who">{t.who}{t.edited && <> <Src k="manual" /></>}{t.state === "ok" && <span className="pok">✓ onaylandı</span>}{t.state === "off" && <span>plandan çıkarıldı</span>}</p>
        <details><summary>Neden ve alternatif</summary><p>{t.why}</p><p>Alternatif: {t.alt}. <button className="plink" onClick={() => edit(t.id, { title: t.alt, alt: t.title, edited: true, state: "open" })}>Bunu seç</button></p></details>
        <div className="ptask__act"><button className="plink" onClick={() => setEditing(t.id)}>Düzelt</button>
          <button className="plink" onClick={() => edit(t.id, { state: t.state === "off" ? "open" : "off" })}>{t.state === "off" ? "Geri al" : "Çıkar"}</button></div>
      </>}
    </li>)}</ol>
    <div className="ptasks__end">
      {approved ? <><p className="pok" role="status">✓ Plan onaylandı: saat {approved}, {count} iş. Kimlik doğrulanmadı, kayıt bu denemede saklanmaz.</p><button className="pbtn pbtn--main" onClick={print}>Tek sayfa çıktı al</button></>
        : <button className="pbtn pbtn--main" disabled={!count} onClick={() => { setEditing(null); approve(); }}>Planı onayla ({count} iş)</button>}
    </div>
  </section>;
}

const PLACES_H = TIME_MODE === "distance" ? "Yakındaki yerleşimler, en yakından uzağa" : "Etkilenebilecek yerler, sırayla";
function Places({ fire }: { fire: ExampleFire }) {
  const list = placeList(fire).slice(0, 8);
  return <section aria-labelledby="pl-h"><h2 id="pl-h">{PLACES_H}</h2>
    <ol className="pplaces">{list.map((p) => <li key={p.name}><strong>{p.name}</strong><span>yangının {num(p.distance_km)} km {POSS[dirName(p.bearing)]}{TIME_MODE === "distance" && downwind(fire, p) && <b className="pdown">➤ rüzgâr yönünde</b>}</span>
      <span>yaklaşık {people(p.population)} kişi</span>{TIME_MODE === "range" && <span>{hourRange(p)}</span>}</li>)}</ol></section>;
}

function Technical({ fire, info }: { fire: ExampleFire; info: MapInfo }) {
  return <details className="ptech"><summary>Kaynaklar ve varsayımlar</summary><ul>
    {TIME_MODE === "distance" && <li>Boyalı dilim bir yayılma tahmini değildir: rüzgârın ittiği yönün iki yanında 45'er derecelik açıdır.</li>}
    <li>Olay örnektir: sabit {num(fire.wind.kmh)} km/sa rüzgâr. Söndürme çalışması hesaba katılmaz.</li>
    <li>Nüfus: Meta HRSL tahmini, en yakın yerleşim adına toplandı. Resmî mahalle nüfusu değildir, turistleri içermez.</li>
    <li>Yollar ve yer adları: OpenStreetMap ({info.osm_date}). Arazi örtüsü: ESA WorldCover ({info.landcover_date}).</li>
    <li>Ulaşımın tek ana yola bağlı olması: Muğla İRAP, 2021. Yetkiler: Orman Yangınlarıyla Mücadele Yönetmeliği, 5 Eylül 2026.</li>
  </ul></details>;
}

function Steps({ fire, step, setStep, theme }: { fire: ExampleFire; step: number; setStep: (i: number) => void; theme: Theme }) {
  const c = COLORS[theme].fire;
  if (TIME_MODE === "distance") return <div className="psteps" aria-label="Harita açıklaması"><span className="pkey"><i style={{ background: c[2], opacity: 0.6 }} />Rüzgârın ittiği yön</span>
    <span className="pkey">Kesik halkalar: {RINGS_KM.join(", ")} km</span></div>;
  if (TIME_MODE === "order") return <div className="psteps" aria-label="Yangın alanı açıklaması"><span className="psteps__t">Yangın nereye önce ulaşabilir <Src k="example" /></span>
    {ORDER_NAMES.map((n, i) => <span key={n} className="pkey"><i style={{ background: c[[1, 3, 4][i]] }} />{n}</span>)}</div>;
  return <div className="psteps" role="group" aria-label="Kaç saat sonrası"><span className="psteps__t">Şu kadar saat sonra <Src k="example" /></span>
    {fire.steps.map((s, i) => <button key={s.h} aria-pressed={i === step} onClick={() => setStep(i)}><i style={{ background: c[i] }} />{s.h}</button>)}
    <span className="psteps__n">{step < 2 ? "1 ve 3 saat doğrulanmadı. " : ""}Kesik çizgi: hızlı ilerlerse</span></div>;
}

function Layers(p: { info: MapInfo; sat: boolean; setSat: (v: boolean) => void; showLand: boolean; setLand: (v: boolean) => void; shade: boolean; setShade: (v: boolean) => void; facilities: Set<FacilityKey>; setFacilities: (s: Set<FacilityKey>) => void; theme: Theme }) {
  const toggle = (k: FacilityKey) => { const s = new Set(p.facilities); if (!s.delete(k)) s.add(k); p.setFacilities(s); };
  const land = useMemo(() => COLORS[p.theme].land, [p.theme]);
  return <details className="players"><summary>Katmanlar</summary><div>
    <span className="pseg" role="group" aria-label="Harita görünümü"><button aria-pressed={!p.sat} onClick={() => p.setSat(false)}>Harita</button><button aria-pressed={p.sat} onClick={() => p.setSat(true)}>Uydu</button></span>
    {!p.sat && <><label className="pcheck"><input type="checkbox" checked={p.showLand} onChange={(e) => p.setLand(e.target.checked)} />Arazi örtüsü <small>ESA, {p.info.landcover_date}</small></label>
      {p.showLand && <ul className="pland">{LAND.map((n, i) => <li key={n}><i style={{ background: land[i] }} />{n}</li>)}</ul>}</>}
    <label className="pcheck"><input type="checkbox" checked={p.shade} onChange={(e) => p.setShade(e.target.checked)} />Dağ ve vadi gölgesi</label>
    {FACILITIES.map((f) => <label key={f.key} className="pcheck"><input type="checkbox" checked={p.facilities.has(f.key)} onChange={() => toggle(f.key)} /><b className="pletter">{f.letter}</b>{f.label} <small>{p.info.facilities[f.key].length}, OSM {p.info.osm_date.slice(0, 7)}{f.note ? `, ${f.note}` : ""}</small></label>)}
    <details className="pmissing"><summary>Veri eksik</summary><ul>{missing(p.info).map((m) => <li key={m}>{m}</li>)}</ul></details>
  </div></details>;
}

/** Yalnız yazdırmada görünen tek sayfa. */
function Sheet({ fire, where, incident, items, approved, shot, sat }: { sat: boolean; fire: ExampleFire; where: Where; incident: Incident; items: Item[]; approved: string | null; shot: string | null }) {
  const a = first(fire);
  return <article className="psheet">
    <p className="psheet__mode">{incident.mode === "drill" ? "TATBİKAT: gerçek olay değil" : "OLAY"} · örnek veri · prototip, operasyonel kullanım için değildir</p>
    <h1>Yangın {whereText(where)}</h1>
    <p>Başlangıç {incident.startedAt.replace("T", " ")}. Rüzgâr {windFrom(fire)}, {num(fire.wind.kmh)} km/sa. En yakın yerleşim: {a.name}, {num(a.distance_km)} km (yaklaşık {people(a.population)} kişi{TIME_MODE === "range" ? `, ${hourRange(a)}` : ""}).</p>
    {shot && <img src={shot} alt="Olay haritası" />}
    {TIME_MODE === "distance" && <p>Boyalı dilim rüzgârın ittiği yöndür, yayılma tahmini değildir. Rüzgâr yönündeki yerleşimler: {placeList(fire).filter((p) => downwind(fire, p)).map((p) => p.name).join(", ") || "yok"}.</p>}
    <h2>Yapılacaklar</h2>
    <table><thead><tr><th>İş</th><th>Kim</th><th>Yapıldı (saat)</th></tr></thead><tbody>{items.filter((t) => t.state === "ok").map((t) => <tr key={t.id}><td>{t.title}</td><td>{t.who}</td><td /></tr>)}</tbody></table>
    <h2>{PLACES_H}</h2>
    <p>{placeList(fire).slice(0, 8).map((p) => `${p.name} (${num(p.distance_km)} km ${dirName(p.bearing)}, yaklaşık ${people(p.population)} kişi)`).join("; ")}</p>
    <p className="psheet__foot">Onay saati {approved ?? "yok"}, nöbetçi görevli, kimlik doğrulanmadı. Tahliye kararı kaymakamlığın, söndürme yönetimi orman idaresinindir. Harita: © OpenStreetMap, OpenMapTiles, ESA WorldCover 2021, Mapzen/AWS{sat ? ", Sentinel-2 cloudless 2024 EOX (CC BY-NC-SA 4.0)" : ""}.</p>
  </article>;
}
