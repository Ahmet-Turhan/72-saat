// Harita renkleri CSS token'larından okunur (tek kaynak: app.css :root). deck.gl RGBA dizisi ister.
export type RGBA = [number, number, number, number];

const hex = (s: string): RGBA => {
  const h = s.trim().replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
};

export interface Palette {
  damage: RGBA[]; noImage: RGBA; buildingPre: RGBA; rampLo: RGBA; rampHi: RGBA;
  person: RGBA; instrument: RGBA; ink: RGBA; rule: RGBA; paper: RGBA; fire: RGBA; burnt: RGBA;
}

let cached: Palette | null = null;
export function palette(): Palette {
  if (cached) return cached;
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => hex(css.getPropertyValue(n) || "#888888");
  cached = {
    damage: [v("--map-dmg-0"), v("--map-dmg-1"), v("--map-dmg-2"), v("--map-dmg-3")],
    noImage: v("--map-no-image"), buildingPre: v("--map-building-pre"),
    rampLo: v("--map-ramp-lo"), rampHi: v("--map-ramp-hi"),
    person: v("--map-person"), instrument: v("--map-instrument"),
    ink: v("--map-ink"), rule: v("--map-rule"), paper: v("--map-paper"),
    fire: v("--map-fire"), burnt: v("--map-burnt"),
  };
  return cached;
}

export const withAlpha = (c: RGBA, a: number): RGBA => [c[0], c[1], c[2], Math.round(a)];

/** Tek tonlu sıralı rampa: düşük değer koyu ve saydam, yüksek değer açık ve opak. */
export function ramp(p: Palette, v: number): RGBA {
  const k = Math.min(1, Math.max(0, v));
  const mix = (i: number) => Math.round(p.rampLo[i] + (p.rampHi[i] - p.rampLo[i]) * k);
  return [mix(0), mix(1), mix(2), Math.round(40 + 170 * k)];
}
