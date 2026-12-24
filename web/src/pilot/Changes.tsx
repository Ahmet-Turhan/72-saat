// Yeniden planlama: onaydan ya da elle düzeltmeden sonra durum değişirse önerilerin neresi değişti, görevli tek tek ya da topluca işler.
import type { Item } from "./Board";
import type { Incident } from "./data";
import { baseId } from "./tasks";

export type Change = { kind: "new"; tip: Item } | { kind: "text"; tip: Item; had: Item; started: boolean } | { kind: "drop"; had: Item };
/** Elle düzeltilen, işareti kaldırılan ve elle eklenen görevlere dokunulmaz; başlamış görev listeden çıkarılmaz. */
export function planChanges(items: Item[], tips: Item[], progress: Incident["progress"]): Change[] {
  const out: Change[] = [], started = (t: Item) => (progress[t.id]?.state ?? "todo") !== "todo";
  for (const tip of tips) {
    const had = items.filter((t) => baseId(t.id) === tip.id).at(-1);
    if (!had) out.push({ kind: "new", tip });
    else if (!had.edited && had.state === "ok" && had.title !== tip.title) out.push({ kind: "text", tip, had, started: started(had) });
  }
  for (const had of items) if (!/^ek-/.test(had.id) && !had.edited && had.state === "ok" && !started(had) && !tips.some((t) => t.id === baseId(had.id))) out.push({ kind: "drop", had });
  return out;
}
export function applyChanges(items: Item[], changes: Change[], tips: Item[]): Item[] {
  let out = items;
  for (const c of changes) {
    if (c.kind === "drop") out = out.filter((t) => t !== c.had);
    else if (c.kind === "text" && !c.started) out = out.map((t) => (t === c.had ? { ...c.tip, id: t.id } : t));
    else if (c.kind === "text") {
      const n = out.filter((t) => baseId(t.id) === c.tip.id).length + 1, k = out.indexOf(c.had) + 1;
      if (n < 10) out = [...out.slice(0, k), { ...c.tip, id: `${c.tip.id}-${n}` }, ...out.slice(k)];
    } else {  // öneri sırasındaki yerine: kendinden önce gelen ilk ortak görevin arkasına
      const before = tips.slice(0, tips.findIndex((t) => t.id === c.tip.id)).reverse().find((t) => out.some((o) => baseId(o.id) === t.id));
      const k = before ? out.length - [...out].reverse().findIndex((o) => baseId(o.id) === before.id) : 0;
      out = [...out.slice(0, k), c.tip, ...out.slice(k)];
    }
  }
  return out;
}

export function Changes({ list, apply }: { list: Change[]; apply: (c: Change[]) => void }) {
  if (!list.length) return null;
  return <section className="pchanges" aria-labelledby="ch-h" role="status"><h2 id="ch-h">Durum değişti, {list.length} öneri var</h2>
    <button className="pbtn pbtn--main" onClick={() => apply(list)}>Hepsini listeye işle</button>
    <ul>{list.map((c) => <li key={c.kind + (c.kind === "drop" ? c.had.id : c.tip.id)}>
      <div><b>{c.kind === "new" ? "Yeni görev" : c.kind === "drop" ? "Artık gerekmiyor" : c.started ? "Yeni görev, öncekinin yeri değişti" : "Görev değişti"}</b>
        <p>{c.kind === "drop" ? c.had.title : c.tip.title}</p>{c.kind === "text" && <p className="pnote">Önceki: {c.had.title}</p>}</div>
      <button className="pbtn pbtn--s" onClick={() => apply([c])}>{c.kind === "new" ? "Ekle" : c.kind === "drop" ? "Çıkar" : "Değiştir"}</button></li>)}</ul>
    <p className="pnote">Elle düzelttiğiniz ve işaretini kaldırdığınız görevlere dokunulmaz. İşledikten sonra planı yeniden onaylayın.</p></section>;
}
