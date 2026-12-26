// Tarayıcıda kalanlar: ekran ayarları ve saha ekranında yazılıp henüz gönderilmeyenler. Sunucuya gitmez; depolama kapalıysa yalnız bellekte durur.
import { useCallback, useSyncExternalStore } from "react";

export function recall<T>(key: string, other: T): T { try { const v = localStorage.getItem(key); return v == null ? other : (JSON.parse(v) as T); } catch { return other; } }
export function keep(key: string, v: unknown) { try { if (v == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); } catch { /* depolama kapalı */ } }

/** Sayfa yenilendi ya da saha ekranından dönüldü mü? Yeni açılışta masa baştan başlar. */
export function comingBack(): boolean {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  return new URLSearchParams(location.search).has("don") || nav?.type === "reload" || nav?.type === "back_forward";
}

const KEY = "saha-taslak", LIFE = 3 * 86_400_000;
type Drafts = Record<string, { v: unknown; at: number }>;
const stored = () => Object.fromEntries(Object.entries(recall<Drafts>(KEY, {})).filter(([, d]) => Date.now() - d.at < LIFE));
const works = (() => { try { localStorage.setItem("deneme", "1"); localStorage.removeItem("deneme"); return true; } catch { return false; } })();
let drafts: Drafts = stored();
const heard = new Set<() => void>(), listen = (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; };
// başka sekmede gönderilen ya da değişen taslak burada da güncellenir
addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) { drafts = stored(); heard.forEach((f) => f()); } });
function putDraft(key: string, v: unknown) {
  if (works) drafts = stored();
  const { [key]: _, ...rest } = drafts;
  drafts = v == null ? rest : { ...rest, [key]: { v, at: Date.now() } };
  keep(KEY, Object.keys(drafts).length ? drafts : null);
  heard.forEach((f) => f());
}
/** Gönderilene kadar telefonda duran taslak. `mine`: gönderilmemiş değişiklik var mı. Kayıttakiyle aynı olunca taslak kalmaz. */
export function useDraft<T extends object>(key: string, from: T): { v: T; mine: boolean; set: (p: Partial<T>) => void; clear: () => void } {
  const d = useSyncExternalStore(listen, () => drafts[key]), v = d ? { ...from, ...(d.v as Partial<T>) } : from, text = JSON.stringify(from);
  const set = useCallback((p: Partial<T>) => { const base = JSON.parse(text) as T, n = { ...base, ...(drafts[key]?.v as Partial<T> | undefined), ...p }; putDraft(key, JSON.stringify(n) === JSON.stringify(base) ? null : n); }, [key, text]);
  return { v, mine: !!d && JSON.stringify(v) !== text, set, clear: useCallback(() => putDraft(key, null), [key]) };
}
