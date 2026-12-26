// Hazırlık listesinin tek sayfalık çıktısı: eksikler, bilinmeyenler, birlikte kopan yerler.
import { dayClock, rough, type GapState, type MapInfo } from "./data";
import { ASK_TEXT, STATE_TEXT, UNKNOWN, type Gap, type Neck } from "./gaps";
import { LIST_DATE, READY } from "./readiness";

export function ReadySheet({ info, gaps, necks, states }: { info: MapInfo; gaps: Gap[]; necks: Neck[]; states: GapState[] }) {
  const of = (key: string) => states.find((s) => s.key === key), cell = (key: string, t: Record<GapState["state"], string>) => { const s = of(key); return `${t[s?.state ?? "open"]}${s?.note ? `: ${s.note}` : ""}`; };
  return <article className="psheet psheet--ready">
    <header><div><p className="psheet__kind">Depreme hazırlık listesi, {READY.district} ilçesi</p><h1>Deprem olmadan önce yapılacaklar</h1></div><p className="psheet__mode"><strong>PROTOTİP</strong>{dayClock(new Date().toISOString())}</p></header>
    <h2>Eksikler</h2>
    <table className="psheet__tasks"><thead><tr><th>Eksik</th><th>Ne yapılacak</th><th>Kim (öneri)</th><th>Durum</th></tr></thead><tbody>{gaps.map((g) => <tr key={g.key}><td><strong>{g.title}</strong>{g.places.length > 0 && <small><br />{g.places.slice(0, 5).map((p) => p.name).join("; ")}{g.places.length > 5 ? ` ve ${g.places.length - 5} yer daha` : ""}</small>}</td><td>{g.todo}</td><td>{g.who}</td><td>{cell(g.key, STATE_TEXT)}</td></tr>)}</tbody></table>
    <h2>Yol kapanınca birlikte kopan yerler</h2>
    <table className="psheet__tasks"><thead><tr><th>Yerleşimler</th><th>Kişi (tahmin)</th><th>Yol üstünde köprü</th></tr></thead><tbody>{necks.slice(0, 8).map((n) => <tr key={n.at.join()}><td>{n.places.slice(0, 6).map((p) => p.name).join(", ")}{n.places.length > 6 ? ` ve ${n.places.length - 6} yer daha` : ""}</td><td>{rough(n.people)}</td><td>{n.bridge ? n.bridge.name ?? "var" : "haritada yok"}</td></tr>)}</tbody></table>
    <h2>Öğrenilecek bilgiler</h2>
    <table className="psheet__tasks"><thead><tr><th>Bilgi</th><th>Kimde</th><th>Durum</th></tr></thead><tbody>{UNKNOWN.map((u) => <tr key={u.key}><td>{u.title}</td><td>{u.who}</td><td>{cell(u.key, ASK_TEXT)}</td></tr>)}</tbody></table>
    <p className="psheet__foot">Prototip, resmî değerlendirme değildir. Kişi sayıları tahmindir, uzaklıklar kuş uçuşudur, yollar açık haritaya göredir ve sahada doğrulanmadı. Kaynaklar: Fethiye Kaymakamlığı toplanma alanları ({LIST_DATE}); Meta HRSL; © OpenStreetMap (ODbL), {info.osm_date}.</p>
  </article>;
}
