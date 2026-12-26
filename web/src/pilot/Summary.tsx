// Durum ekranının başındaki özet: dört sayı ve sıradaki acil işler.
import { useState } from "react";
import type { Alert, Send } from "./alerts";

export interface Tile { key: string; big: string; text: string; sub?: string; go: () => void }
export function Summary({ tiles, alerts, onSend, onTab }: { tiles: Tile[]; alerts: Alert[]; onSend: (s: Send) => void; onTab: (t: "gorev" | "ekip") => void }) {
  const [all, setAll] = useState(false), shown = all ? alerts : alerts.slice(0, 3);
  return <section className="pboard" aria-label="Özet">
    <div className="pboard__tiles">{tiles.map((t) => <button key={t.key} type="button" onClick={t.go}><b>{t.big}</b><span>{t.text}</span>{t.sub && <small>{t.sub}</small>}</button>)}</div>
    {alerts.length > 0 && <div className="pboard__now"><h2>Şimdi ilgilenin</h2><ul>{shown.map((a) => <li key={a.id}><div><b>{a.text}</b>{a.place && <span>{a.place}</span>}</div>
      {a.act && <button type="button" className="pbtn pbtn--s" aria-label={`${a.act[0] === "send" ? "Ekip gönder" : "Aç"}: ${a.text}${a.place ? `, ${a.place}` : ""}`} onClick={() => (a.act![0] === "send" ? onSend(a.act![1]) : onTab(a.act![1]))}>{a.act[0] === "send" ? "Ekip gönder" : "Aç"}</button>}</li>)}</ul>
      {alerts.length > 3 && <button type="button" className="plink" onClick={() => setAll(!all)}>{all ? "İlk üçünü göster" : `${alerts.length - 3} iş daha`}</button>}</div>}
  </section>;
}
