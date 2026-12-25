// Harita geometrisi: hepsi yaklaşık düzlem hesabı (il ölçeğinde yeterli), yayılma tahmini değildir.
import type { LonLat } from "./data";

const KM = 111.32, rad = (d: number) => (d * Math.PI) / 180, kx = (lat: number) => KM * Math.cos(rad(lat));
export function kmBearing(a: LonLat, b: LonLat): { km: number; deg: number } {
  const dx = (b[0] - a[0]) * kx((a[1] + b[1]) / 2), dy = (b[1] - a[1]) * KM;
  return { km: Math.hypot(dx, dy), deg: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 };
}
/** Yönü (derece) ve uzaklığı (km) verilen nokta. */
export const away = ([x, y]: LonLat, deg: number, km: number): LonLat => [x + (Math.sin(rad(deg)) * km) / kx(y), y + (Math.cos(rad(deg)) * km) / KM];
export function inside(rings: LonLat[][], [x, y]: LonLat): boolean {
  let odd = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) odd = !odd;
  return odd;
}
/** Çizilen alan mahalleye değiyor mu? Köşelerden biri öbürünün içindeyse değiyor sayılır. */
export const touches = (ring: LonLat[], rings: LonLat[][]) => ring.some((p) => inside(rings, p)) || rings.some((r) => r.some((p) => inside([ring], p)));
/** Serbest çizilen çizgiyi az köşeye indirir (Douglas-Peucker, ekran pikseliyle). */
export function simplify<T extends { x: number; y: number }>(line: T[], px: number): T[] {
  if (line.length < 3) return line;
  const a = line[0], b = line[line.length - 1], len = Math.hypot(b.x - a.x, b.y - a.y);
  let far = 0, at = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const p = line[i], d = len < 1 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len;
    if (d > far) { far = d; at = i; }
  }
  return far <= px ? [a, b] : [...simplify(line.slice(0, at + 1), px).slice(0, -1), ...simplify(line.slice(at), px)];
}
const side = (a: LonLat, b: LonLat, c: LonLat) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** Çizilen sınır kendini kesiyor mu? (sunucu da aynı denetimi yapar) */
export function crosses(ring: LonLat[]): boolean {
  const n = ring.length, e = ring.map((p, i) => [p, ring[(i + 1) % n]] as const);
  return e.some(([a, b], i) => e.some(([c, d], j) => j > i + 1 && !(i === 0 && j === n - 1) && side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0));
}
function hull(pts: LonLat[]): LonLat[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const half = (q: LonLat[]) => { const h: LonLat[] = []; for (const c of q) { while (h.length > 1 && side(h[h.length - 2], h[h.length - 1], c) <= 0) h.pop(); h.push(c); } return h.slice(0, -1); };
  return [...half(p), ...half(p.reverse())];
}
const close = (r: LonLat[]) => [...r, r[0]];
/** Yangının çevresinde `km` uzaklık halkası: tek noktada daire, çizilmiş sınırda sınırın dış çevresinden ölçülür. */
export function ringAt(shape: LonLat[], km: number): LonLat[] {
  return Array.from({ length: 73 }, (_, i) => {
    const t = rad(i * 5), k = Math.cos(rad(shape[0][1]));
    const far = shape.reduce((a, b) => ((b[0] - a[0]) * k * Math.sin(t) + (b[1] - a[1]) * Math.cos(t) > 0 ? b : a));
    return away(far, i * 5, km);
  });
}
/** Rüzgârın ittiği yön (±45°), `km` uzunlukta. */
export const windArea = (shape: LonLat[], toDeg: number, km: number): LonLat[] =>
  close(hull(shape.concat(hull(shape).flatMap((p) => Array.from({ length: 31 }, (_, i) => away(p, toDeg - 45 + i * 3, km))))));
export const center = (s: LonLat[]): LonLat => [s.reduce((a, p) => a + p[0], 0) / s.length, s.reduce((a, p) => a + p[1], 0) / s.length];
export function hectares(ring: LonLat[]): number {
  const k = kx(ring[0][1]);
  return Math.abs(ring.reduce((s, a, i) => { const b = ring[(i + 1) % ring.length]; return s + (a[0] - ring[0][0]) * k * (b[1] - ring[0][1]) * KM - (b[0] - ring[0][0]) * k * (a[1] - ring[0][1]) * KM; }, 0)) * 50;
}
/** Çizgi üzerindeki en yakın nokta ve uzaklığı. */
export function nearestOnLine(line: LonLat[], p: LonLat): { at: LonLat; km: number } {
  let best = { at: line[0], km: kmBearing(line[0], p).km };
  const k = Math.cos(rad(p[1]));
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], dx = (b[0] - a[0]) * k, dy = b[1] - a[1], l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * k * dx + (p[1] - a[1]) * dy) / l)) : 0;
    const at: LonLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], km = kmBearing(at, p).km;
    if (km < best.km) best = { at, km };
  }
  return best;
}
/** Yeni noktayı sınırın en yakın kenarına ekler: boş yere dokununca sınır oraya uzar. */
export function insertPoint(ring: LonLat[], p: LonLat): LonLat[] {
  const d = ring.map((a, i) => nearestOnLine([a, ring[(i + 1) % ring.length]], p).km), i = d.indexOf(Math.min(...d));
  return [...ring.slice(0, i + 1), p, ...ring.slice(i + 1)];
}
/** Yerin yangına uzaklığı: sınır çizildiyse sınırdan, yoksa işaretlenen noktadan. İçerideyse 0. */
export function distanceTo(shape: LonLat[], p: LonLat): number {
  if (shape.length < 3) return kmBearing(shape[0], p).km;
  return inside([shape], p) ? 0 : nearestOnLine(close(shape), p).km;
}
