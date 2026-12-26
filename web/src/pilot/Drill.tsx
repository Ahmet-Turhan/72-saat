// Zamana karşı tatbikat: başlatma formu, saat çubuğu ve karne. Olayların sırası ve karnenin hesabı sunucudadır (drill.py).
import { useEffect, useRef, useState } from "react";
import { api, type CardPart, type CardRow, type DrillKey, type Incident, type LonLat } from "./data";
import { FormEnd } from "./Quake";

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const took = (s: number) => (s < 60 ? `${s}\u00a0sn` : `${Math.floor(s / 60)}\u00a0dk${s % 60 ? ` ${s % 60}\u00a0sn` : ""}`);

const CHOICES: [DrillKey, string, string][] = [
  ["deprem", "Deprem ve tsunami uyarısı", "1957 Fethiye depremi (M 7,3) bugün olsaydı. Yıkık bina, yangın, kapanan yol, kıyı uyarısı."],
  ["sel", "Sel ve heyelan", "Su basan evler, mahsur kalanlar, heyelanla kapanan tek yol."]];
export function DrillForm({ busy, failed, onStart, onCancel }: { busy: boolean; failed: boolean; onStart: (k: DrillKey) => void; onCancel: () => void }) {
  const [pick, setPick] = useState<DrillKey>("deprem");
  return <form className="pform" aria-labelledby="df-h" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }} onSubmit={(e) => { e.preventDefault(); onStart(pick); }}>
    <h1 id="df-h">Zamana karşı tatbikat</h1>
    <p>10 dakika sürer. Olaylar birbiri ardına gelir, siz birimlere iletirsiniz. Sonunda neye yetiştiğinizi gösteren bir karne çıkar.</p>
    <fieldset className="pmodes pmodes--two"><legend>Hangi afet?</legend>{CHOICES.map(([k, t, n]) => <label key={k} className="pmode3"><input type="radio" name="tatbikat" checked={pick === k} onChange={() => setPick(k)} /><b>{t}</b><small>{n}</small></label>)}</fieldset>
    <ol className="pdhow"><li><b>Bildirimi okuyun.</b> Yeni olay üstteki çubukta ve haritada görünür.</li><li><b>Birime iletin.</b> "Şimdi ilgilenin" listesinde "İlet" deyin, gerekirse dış kurumdan da isteyin. Bir birim aynı anda en çok iki işe ekip çıkarır.</li><li><b>Planı onaylayın.</b> Görevler sekmesinde hazır listeyi gözden geçirin.</li></ol>
    {failed && <p className="perr" role="alert">Başlatılamadı. Bağlantıyı kontrol edip yeniden deneyin.</p>}
    <FormEnd busy={busy} onCancel={onCancel} />
  </form>;
}

/** Üst çubuk: geçen süre, son gelen bilgi. Sunucuya iki saniyede bir sorar; günlük yalnız uzadığı için eski yanıt yeniyi ezmez. */
export function DrillBar({ incident, busy, onNews, onClock, onEnd, go }: { incident: Incident; busy: boolean; onNews: (i: Incident) => void; onClock: (k: "pause" | "resume") => void; onEnd: () => void; go: (at: LonLat) => void }) {
  const d = incident.drill!, { id } = incident, base = useRef({ s: d.elapsed, t: performance.now() }), [, tick] = useState(0), [ask, setAsk] = useState(false), [lost, setLost] = useState(false);
  const news = useRef(onNews); news.current = onNews;
  useEffect(() => { base.current = { s: d.elapsed, t: performance.now() }; }, [d]);
  useEffect(() => {
    if (d.paused) return;
    let live = true;
    const load = () => api.get(id).then((r) => { if (!live) return; setLost(false); base.current = { s: r.drill!.elapsed, t: performance.now() }; news.current(r); }).catch(() => live && setLost(true));
    void load();
    const a = setInterval(load, 2000), b = setInterval(() => tick((n) => n + 1), 500);
    return () => { live = false; clearInterval(a); clearInterval(b); };
  }, [id, d.paused]);
  const s = Math.min(d.total, d.paused ? d.elapsed : base.current.s + (performance.now() - base.current.t) / 1000), last = d.news.at(-1);
  return <div className="pdrill" data-paused={d.paused || undefined}>
    <div className="pdrill__clock"><b role="timer">{mmss(s)}</b><span>/ {mmss(d.total)}</span><progress max={d.total} value={s} aria-label="Geçen süre" /></div>
    <p className="pdrill__news" role="status">{lost ? <strong>Sunucuya ulaşılamıyor, yeniden deneniyor…</strong> : d.paused ? <strong>Tatbikat duraklatıldı.</strong> : last ? <span key={last.id} className="pdrill__new"><small>{mmss(last.seconds)}</small> <strong>{last.text}</strong></span> : <span>Tatbikat başladı, ilk bildirim birazdan gelecek.</span>}
      {!d.paused && !lost && last?.at && <button type="button" className="plink" onClick={() => go(last.at!)}>Haritada gör</button>}</p>
    {ask ? <div className="pdrill__end" role="alertdialog" aria-label="Tatbikatı bitir"><span>Bitirip karneye geçilsin mi?</span><button type="button" className="pbtn pbtn--s" autoFocus onClick={() => setAsk(false)}>Vazgeç</button><button type="button" className="pbtn pbtn--s pbtn--main" disabled={busy} onClick={onEnd}>Bitir</button></div>
      : <div className="pdrill__end"><button type="button" className={`pbtn pbtn--s`} disabled={busy} onClick={() => onClock(d.paused ? "resume" : "pause")}>{d.paused ? "Sürdür" : "Duraklat"}</button><button type="button" className="pbtn pbtn--s" onClick={() => setAsk(true)}>Bitir</button></div>}
  </div>;
}

const MARK: Record<CardRow["state"], [string, string]> = { ok: ["✓", "zamanında"], late: ["!", "geç"], miss: ["✕", "eksik"], open: ["–", "süre yetmedi"] };
const partText = (p: CardPart) => `${p.label}: ${p.seconds != null ? `${took(p.seconds)}${p.who ? ` (${p.who})` : ""}${p.state === "late" ? ", geç" : ""}` : p.state === "open" ? "süre yetmedi" : "yapılmadı"}`;
/** Karne: tek puan verilmez, neyin yapıldığı ve neyin kaçtığı yazılır. Geliştirilecekler önce gelir. */
export function DrillCard({ incident, busy, again }: { incident: Incident; busy: boolean; again: () => void }) {
  const d = incident.drill!, rows = d.card ?? [], counted = rows.filter((r) => r.state !== "open"), ok = counted.filter((r) => r.state === "ok"), rank = { miss: 0, late: 1, open: 2, ok: 3 };
  return <section className="pcardx" aria-labelledby="dk-h">
    <h2 id="dk-h">Tatbikat karnesi</h2>
    {counted.length ? <p className="pcardx__big"><b>{ok.length}/{counted.length}</b> iş zamanında ve eksiksiz</p> : <p>Tatbikat erken bitti, sayılacak iş olmadı.</p>}
    <p className="pnote">{d.title}, {mmss(d.elapsed)} sürdü. Zamanında: bildirimden sonra {took(d.target)} içinde. Bu süre tatbikat için seçildi, resmî değildir.</p>
    <ul>{[...rows].sort((a, b) => rank[a.state] - rank[b.state]).map((r) => <li key={r.id} data-state={r.state}><i aria-hidden="true">{MARK[r.state][0]}</i><div><b>{r.title}</b>{r.parts.length > 0 ? <span>{r.parts.map(partText).join(" · ")}</span> : <span>{r.state === "ok" ? "Uyuldu" : "Uyulmadı"}</span>}{(r.state === "miss" || r.state === "late") && r.tip && <p>{r.tip}</p>}</div><small>{MARK[r.state][1]}</small></li>)}</ul>
    <button type="button" className="pbtn pbtn--main" disabled={busy} onClick={again}>Aynı tatbikatı yeniden dene</button>
  </section>;
}
