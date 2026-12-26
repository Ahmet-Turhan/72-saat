// Harita işaretleri: her türün kendi simgesi ve rengi. Yakın işaretler üst üste binmez, tek etikette sayıyla toplanır.
import type { ReportKind } from "./data";

export type MarkKey = ReportKind | "road";
export const MARK_COLOR: Record<MarkKey, string> = { trapped: "#b3261e", collapse: "#b3261e", fire: "#c2410c", smoke: "#565b61", flooded: "#0b5fd6", landslide: "#7a4a12", road: "#171c20", unreached: "#5b4a00", ok: "#1d6b3a" };
/** Etiketteki sıra: en acil olan solda. */
export const MARK_KEYS: MarkKey[] = ["trapped", "collapse", "fire", "smoke", "flooded", "landslide", "road", "unreached"];
const PATH: Record<MarkKey, string> = {
  trapped: "M12 2.5a4 4 0 1 1 0 8a4 4 0 0 1 0-8ZM4 21.500c0-5.500 3.200-9 8-9s8 3.500 8 9Z",
  collapse: "M3 21V11l7-6 1.500 5-2 3 3 3-1.500 5ZM14 21l1.500-5-2.500-3.500 1-5.500 7 4v10Z",
  fire: "M12 2c1 4.500 6.500 6.500 6.500 12.500a6.500 6.500 0 0 1-13 0c0-2.500 1.200-4.200 2.700-5.700.2 1.700.9 2.700 2 3.200C9.500 8.500 10 5 12 2Z",
  smoke: "M6.500 19a4.500 4.500 0 0 1-.6-8.950A6 6 0 0 1 17.300 8.600 5.200 5.200 0 0 1 17 19Z",
  flooded: "M12 2C12 2 5 10.500 5 15a7 7 0 0 0 14 0C19 10.500 12 2 12 2Z",
  landslide: "M2 21V5l15 16ZM14.500 11a2.700 2.700 0 1 0 5.400 0a2.700 2.700 0 1 0-5.400 0ZM9 5a2.200 2.200 0 1 0 4.400 0A2.200 2.200 0 1 0 9 5Z",
  road: "M3 9h18v6H3Z",
  unreached: "M10.300 18h3.400v3.400h-3.400ZM12 2.600c-3.400 0-5.700 1.900-6 5h3.300c.2-1.300 1.100-2.100 2.600-2.100 1.500 0 2.500.8 2.500 2 0 1.100-.6 1.700-1.900 2.600-1.700 1.100-2.300 2.300-2.200 4.300v1.200h3.200v-.900c0-1.300.4-1.900 1.900-2.900 1.700-1.200 2.500-2.500 2.500-4.400 0-2.900-2.400-4.800-5.900-4.800Z",
  ok: "M9.500 19.500 3 13l2.500-2.500 4 4L18.500 5.500 21 8Z",
};
export const MarkIcon = ({ k }: { k: MarkKey }) => <svg className="pmk" viewBox="-6 -6 36 36" aria-hidden="true"><circle cx="12" cy="12" r="18" fill={MARK_COLOR[k]} /><path d={PATH[k]} fill="#fff" transform="translate(2.4 2.4) scale(.8)" /></svg>;

export const HELI = "M2.500 3.500h15v2h-6.500v2.200h2.300c3.500 0 6.200 2.700 6.200 6.100V15.500H10.500c-2 0-3.700-1.100-4.500-2.900L1.800 11.200V7.700h1.900l1.300 2h4V5.500h-6.500ZM14 9.600v3h3.500c-.3-1.700-1.700-3-3.500-3ZM7.500 17.500h12v2h-12Z";
export const HeliIcon = () => <svg className="pheli" viewBox="0 0 24 24" aria-hidden="true"><path d={HELI} fill="currentColor" fillRule="evenodd" /></svg>;
const R = 2, H = 28, PAD = 3;   // piksel oranı, etiket yüksekliği, beyaz çerçeve payı
/** "pm|flooded:3|trapped:1|" kimliğinden etiket resmi çizer. Başka kimlikte null. */
export function drawMark(id: string): ImageData | null {
  if (id.startsWith("heli|")) {   // katman simgesi: "heli|renk"
    const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    g.canvas.width = g.canvas.height = 15 * R; g.scale((15 * R) / 24, (15 * R) / 24); g.fillStyle = id.slice(5); g.fill(new Path2D(HELI), "evenodd");
    return g.getImageData(0, 0, g.canvas.width, g.canvas.height);
  }
  if (!id.startsWith("pm|")) return null;
  const parts = id.slice(3).split("|").filter(Boolean).map((p) => { const [k, n] = p.split(":"); return { k: k as MarkKey, n: Number(n) }; });
  const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!g || !parts.length) return null;
  const font = "500 15px system-ui, sans-serif";
  g.font = font;
  const wide = parts.map(({ n }) => H + (n > 1 ? g.measureText(String(n)).width + 5 : 0)), total = wide.reduce((a, b) => a + b, 0);
  g.canvas.width = Math.ceil(total + PAD * 2) * R; g.canvas.height = (H + PAD * 2) * R;
  g.scale(R, R); g.font = font; g.textBaseline = "middle";
  g.fillStyle = "#fff"; g.beginPath(); g.roundRect(0, 0, total + PAD * 2, H + PAD * 2, H / 2 + PAD); g.fill();
  g.beginPath(); g.roundRect(PAD, PAD, total, H, H / 2); g.clip();
  let x = PAD;
  parts.forEach(({ k, n }, i) => {
    g.fillStyle = MARK_COLOR[k]; g.fillRect(x, PAD, wide[i] + 0.5, H);
    if (i) { g.fillStyle = "#fff"; g.fillRect(x - 0.75, PAD, 1.5, H); }
    g.save(); g.translate(x + 5.5, PAD + 5.5); g.scale(17 / 24, 17 / 24); g.fillStyle = "#fff"; g.fill(new Path2D(PATH[k])); g.restore();
    if (n > 1) { g.fillStyle = "#fff"; g.fillText(String(n), x + H - 3, PAD + H / 2 + 1); }
    x += wide[i];
  });
  return g.getImageData(0, 0, g.canvas.width, g.canvas.height);
}
export const MARK_RATIO = R;
