// Yer arama (sunucudaki internetsiz dizin) ve operatörün kaydettiği yerler.
import { useEffect, useRef, useState } from "react";
import { placesApi, search, type Hit, type LonLat, type SavedPlace } from "./data";

const NOTE = { number: "Bu numara burada kayıtlı değil. Yakın sonuçlar:", similar: "Tam karşılığı yok, benzer yazılanlar:" };
/** Sonuca uygun yakınlık: ilçe geniş, sokak ve adres yakın görünür. */
export const zoomFor = (h: Hit) => (/^(Şehir|İlçe)/.test(h.kind) ? 13 : /^(Mahalle|Mezra|Mevki|Tepe|Koy)/.test(h.kind) ? 14.3 : /^(Sokak|Cadde|Bulvar|Yol)$/.test(h.kind) ? 16 : 17);

export function Search({ center, onGo, onClear }: { center: () => LonLat | null; onGo: (h: Hit) => void; onClear: () => void }) {
  const [text, setText] = useState(""), [open, setOpen] = useState(false), [sel, setSel] = useState(0);
  const [res, setRes] = useState<{ q: string; note: "number" | "similar" | null; results: Hit[] } | null>(null), [failed, setFailed] = useState(false);
  const q = text.trim(), input = useRef<HTMLInputElement>(null), wanted = useRef<string | null>(null);

  useEffect(() => {
    if (q.length < 2) { setRes(null); setFailed(false); return; }
    const stop = new AbortController();
    const t = setTimeout(() => search(q, center(), stop.signal).then((r) => { setRes({ q, ...r }); setSel(0); setFailed(false); })
      .catch(() => { if (!stop.signal.aborted) { setRes(null); setFailed(true); } }), 140);
    return () => { clearTimeout(t); stop.abort(); };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (h: Hit) => { wanted.current = null; setText(h.name); setOpen(false); input.current?.blur(); onGo(h); };
  // sonuç gelmeden Enter'a basıldıysa ilk sonuç gelince gidilir
  useEffect(() => { if (res && wanted.current === res.q && res.results[0]) go(res.results[0]); }, [res]); // eslint-disable-line react-hooks/exhaustive-deps
  const hits = res?.results ?? [], show = open && q.length >= 2 && (res !== null || failed);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") setOpen(false);
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) { e.preventDefault(); setOpen(true); setSel((i) => (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length); }
  };
  return <form className="psearch" role="search" onSubmit={(e) => { e.preventDefault(); if (res?.q === q && hits[sel]) go(hits[sel]); else wanted.current = q; }}>
    <input ref={input} type="search" role="combobox" aria-expanded={show} aria-controls="yer-sonuc" aria-activedescendant={show && hits.length ? `yer-${sel}` : undefined} aria-autocomplete="list" autoComplete="off"
      aria-label="Yer ara" placeholder="Mahalle, sokak, işletme veya okul ara" value={text} onKeyDown={key} onFocus={(e) => { setOpen(true); e.target.select(); }} onBlur={() => setOpen(false)}
      onChange={(e) => { wanted.current = null; setText(e.target.value); setOpen(true); if (!e.target.value) onClear(); }} />
    {show && <div className="psearch__box" onMouseDown={(e) => e.preventDefault()}>
      {failed ? <p>Arama şu anda çalışmıyor.</p> : !hits.length ? <p>Bulunamadı. Mahalle adıyla deneyin ya da haritada elle bulun; bazı adresler açık veride yok.</p> : res?.note && <p>{NOTE[res.note]}</p>}
      <ul id="yer-sonuc" role="listbox" aria-label="Bulunan yerler">{hits.map((h, i) => <li key={`${h.name}${h.lon},${h.lat}`} id={`yer-${i}`} role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onClick={() => go(h)}>
        <span>{h.name}</span><small>{[h.kind, h.area].filter(Boolean).join(" · ")}</small></li>)}</ul>
    </div>}
  </form>;
}

/** Tek dokunuşla dönülen yerler. Sunucuda saklanır: sayfa yenilense de, başka bilgisayardan açılsa da durur. */
export function Saved({ suggest, view, onGo, onHome, back }: { suggest: Hit | null; view: () => { at: LonLat; zoom: number } | null; onGo: (p: SavedPlace) => void; onHome: () => void; back: (() => void) | null }) {
  const [list, setList] = useState<SavedPlace[]>([]), [edit, setEdit] = useState(false), [name, setName] = useState(""), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { placesApi.list().then(setList).catch(() => setError("Kayıtlı yerler yüklenemedi.")); }, []);
  const run = async (work: () => Promise<SavedPlace[]>) => {
    setBusy(true); setError(null);
    try { setList(await work()); return true; } catch (e) {
      const s = String(e);
      setError(s.endsWith("409") ? "Bu ad zaten var ya da liste dolu (en çok 30)." : s.endsWith("422") ? "Burası Muğla dışında, kaydedilemez." : "Kaydedilemedi, yeniden deneyin.");
      return false;
    } finally { setBusy(false); }
  };
  const add = async () => {
    const v = view();
    if (!v || !name.trim()) return;
    const at = suggest ? ([suggest.lon, suggest.lat] as LonLat) : v.at;
    if (await run(() => placesApi.add({ name: name.trim(), lon: at[0], lat: at[1], zoom: v.zoom }))) { setName(""); setEdit(false); }
  };
  return <div className="psaved">
    <div className="psaved__row" role="group" aria-label="Kayıtlı yerler">
      {back && <button type="button" className="psaved__back" onClick={back}>Olaya dön</button>}
      <button type="button" onClick={onHome}>Tüm Muğla</button>
      {list.map((p) => <button type="button" key={p.id} onClick={() => onGo(p)}><span aria-hidden="true">★</span> {p.name}</button>)}
      <button type="button" aria-expanded={edit} onClick={() => { setEdit(!edit); setName(suggest?.name.slice(0, 60) ?? ""); setError(null); }}>{edit ? "Kapat" : "+ Yer kaydet"}</button>
    </div>
    {(edit || error) && <div className="psaved__form">
      {edit && <><form onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <label htmlFor="yer-ad">{suggest ? "Aradığınız yer kaydedilecek" : "Haritanın şu anki yeri kaydedilecek"}</label>
        <div><input id="yer-ad" value={name} maxLength={60} autoFocus placeholder="Ad verin, ör. Fethiye" onChange={(e) => setName(e.target.value)} /><button className="pbtn pbtn--main" disabled={busy || !name.trim()}>Kaydet</button></div>
      </form>
      {list.length > 0 && <ul>{list.map((p) => <li key={p.id}><span>{p.name}</span><button type="button" className="plink" disabled={busy} aria-label={`${p.name} kaydını kaldır`} onClick={() => void run(() => placesApi.remove(p.id))}>Kaldır</button></li>)}</ul>}</>}
      {error && <p className="perr" role="alert">{error}</p>}
    </div>}
  </div>;
}
