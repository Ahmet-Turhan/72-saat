import { useEffect, useRef } from "react";
import type { AreaMeta } from "./data";
import { clock, fmt, t as tr, type Lang } from "./i18n";

type Meta = Pick<AreaMeta, "horizon_h" | "origin_utc" | "drones_from_h" | "teams_from_h" | "damage_layer_h">;
interface Mark { h: number; label: string; kind: string }
interface Props {
  meta: Meta; time: number; setTime: (h: number) => void; playing: boolean; setPlaying: (b: boolean) => void; lang: Lang;
  marks?: Mark[]; phase?: string; phaseOn?: boolean;   // başka afet türü kendi işaretlerini ve evre metnini verir
}

// Zaman çizgisi: T+0 … T+72, olay işaretleri ve okunan saat (panelin imzası)
export default function Timeline({ meta, time, setTime, playing, setPlaying, lang, marks: custom, phase, phaseOn }: Props) {
  const raf = useRef(0);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000; last = now;
      setTime(Math.min(meta.horizon_h, time + dt * 2));   // 1 sn = 2 saat
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, time, meta.horizon_h, setTime]);
  useEffect(() => { if (time >= meta.horizon_h) setPlaying(false); }, [time, meta.horizon_h, setPlaying]);

  const pct = (h: number) => `${(100 * h) / meta.horizon_h}%`;
  const marks = custom ?? [
    { h: meta.drones_from_h, label: tr(lang, "dronesStart"), kind: "cool" },
    { h: meta.teams_from_h, label: tr(lang, "teamsStart"), kind: "person" },
    { h: meta.damage_layer_h, label: tr(lang, "damageArrives"), kind: "event" },
  ].filter((m) => Number.isFinite(m.h));
  const post = phaseOn ?? time >= meta.damage_layer_h;
  const tick = meta.horizon_h <= 72 ? 12 : meta.horizon_h <= 168 ? 24 : 48;
  const ticks = Array.from({ length: Math.floor(meta.horizon_h / tick) + 1 }, (_, i) => i * tick);
  return (
    <section className="timeline" aria-label="timeline">
      <div className="timeline__reading">
        <span className="reading">T+{fmt(lang, time, 1)} {tr(lang, "hours")}</span>
        <span className="measured muted">{clock(lang, meta.origin_utc, time)}</span>
      </div>
      <div className="timeline__track">
        <div className="timeline__marks" aria-hidden="true">
          {marks.map((m) => (
            <span key={m.label} className={`mark mark--${m.kind}${m.h > meta.horizon_h * 0.6 ? " mark--end" : ""}`} style={{ left: pct(m.h) }}>
              <span className="mark__label">{m.label} <span className="measured">T+{fmt(lang, m.h, 1)}</span></span>
            </span>
          ))}
        </div>
        <input type="range" min={0} max={meta.horizon_h} step={0.05} value={time}
          onChange={(e) => { setPlaying(false); setTime(Number(e.target.value)); }}
          aria-label="T+" aria-valuetext={`T+${fmt(lang, time, 1)} ${tr(lang, "hours")}`} />
        <div className="timeline__scale measured muted" aria-hidden="true">
          {ticks.map((h) => <span key={h} style={{ left: pct(h) }}>{h}</span>)}
        </div>
      </div>
      <div className="timeline__side">
        <button className="btn btn--primary" type="button" onClick={() => { if (time >= meta.horizon_h) setTime(0); setPlaying(!playing); }}>
          {playing ? tr(lang, "pause") : tr(lang, "play")}
        </button>
        <p className={`phase ${post ? "phase--post" : ""}`}>{phase ?? (post ? tr(lang, "phasePost") : tr(lang, "phasePre"))}</p>
      </div>
    </section>
  );
}
