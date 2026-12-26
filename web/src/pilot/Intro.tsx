// Açılış: uygulamayı ilk kez gören birine ne işe yaradığını haritadaki örnekle gösterir. Bir kez kendiliğinden, sonra "Nasıl çalışır?" ile açılır.
import type { LonLat } from "./data";
import type { MapState } from "./style";

const KAYAKOY: LonLat = [29.08746, 36.57813], KARAGEDIK: LonLat = [29.10971, 36.68704];
const REPORTS = [{ id: "ornek-1", at: KAYAKOY, place: "Kayaköy", kind: "trapped" as const, open: true }, { id: "ornek-2", at: KARAGEDIK, place: "Karagedik", kind: "flooded" as const, open: true }];
type Scene = Pick<MapState, "shock" | "ahead" | "pin">;
const shock = (reports: typeof REPORTS): MapState["shock"] => ({ at: null, label: "", rings: [], reports, roads: [] });
const ORDER = [{ name: "Kayaköy", at: KAYAKOY, state: "trapped" }, { name: "Karagedik", at: KARAGEDIK, state: "flooded" }, { name: "Çamköy", at: [29.18386, 36.65965] as LonLat, state: "none" }, { name: "Yanıklar", at: [29.05237, 36.70646] as LonLat, state: "none" }];
/** Haritadaki örnek görüntüler; adımlarla aynı sırada. */
export const SCENES: Scene[] = [
  { shock: shock(REPORTS), ahead: [], pin: null },
  { shock: shock(REPORTS), ahead: ORDER, pin: null },
  { shock: shock(REPORTS.slice(0, 1)), ahead: ORDER.slice(0, 1), pin: { name: "Zabıta: 2 ekip yola çıktı", at: [29.14025, 36.57089] } },
];
export const SCENE_BOX: [LonLat, LonLat] = [[29.03, 36.555], [29.21, 36.72]];

const STEPS = [
  ["Haberi girin", "Yangının yerine dokunun, deprem ve selde ilçeyi seçin. Mahallelerden gelen bildirimleri haritada işaretleyin."],
  ["Sıraya bakın", "Önce bakılacak mahalleler numaralanır, nedeni yanında yazar."],
  ["Birime iletin", "Zabıta'ya, Fen İşleri'ne ya da ilgili birime iletin. Birim kaç ekip çıkardığını, vardığını ve bitirdiğini yazar."],
];
export function Intro({ scene, setScene, onDrill, onDesk }: { scene: number; setScene: (n: number) => void; onDrill: () => void; onDesk: () => void }) {
  return <section className="pintro" aria-labelledby="in-h">
    <h1 id="in-h"><span>Afet haberi geldi.</span>{" "}<span>Önce hangi mahalleye?</span></h1>
    <p className="pintro__lead">72 Saat, Muğla'da yangın, deprem ve sel sırasında belediyenin afet masasına yardım eder. Gelen haberi siz girersiniz. Bakılacak yerleri sıraya koyar, işi hangi birimin yapabileceğini gösterir.</p>
    <ol>{STEPS.map(([title, text], n) => <li key={title}><button type="button" aria-pressed={scene === n} onClick={() => setScene(n)}><b>{n + 1}</b><span><strong>{title}</strong>{text}</span></button></li>)}</ol>
    <div className="pintro__go"><button type="button" className="pbtn pbtn--main" onClick={onDrill}>10 dakikalık tatbikatı dene</button><button type="button" className="pbtn" onClick={onDesk}>Afet masasını aç</button></div>
    <p className="pintro__note">Prototiptir, yalnız tatbikat içindir. Acil durumda 112 aranır.</p>
  </section>;
}
