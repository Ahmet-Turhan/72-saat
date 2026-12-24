"""Orman yangını bölgeleri için PDF özet raporu (kurallar web/src/fire.ts ve FireView.tsx ile aynı)."""

from __future__ import annotations

import math
from datetime import datetime, timedelta

from saat72.api import report as base
from saat72.api.report import BLUE, INK, MAP_N, MUTED, RULE, TOP_N, _num, _points

ACTIVE_H = 12        # son 12 saatteki sıcak noktalar "aktif"
CELL_HA = 6.25       # 250 m hücre
MIN_DRAWN = 0.01     # bundan düşük öncelikli hücre haritada çizilmez (dosya küçük kalsın)
BURNT, HOT = (222, 190, 172), (196, 28, 18)
COMPASS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"]

T = {
    "tr": {
        "prototype": "Karar destek prototipi. Operasyonel kullanım için değildir. Yangın davranışı ve söndürme etkisi "
                     "modellenmez; hava aracı parametreleri ve filo kurgusaldır.",
        "scenario": "Gerçek bir yangın değil. Yangın, yanabilir arazide rüzgâr yönünde elips biçiminde yayılır. Eğim, nem ve "
                    "söndürme hesaba katılmaz, doğrulama yoktur.",
        "assume": "Varsayımlar: rüzgâr {dir} yönüne eser, baş yayılma hızı {rate} km/sa, elips boy/en oranı {lb}.",
        "basis": "Öncelik dayanağı: T+{h} karar anı; o ana kadarki sıcak noktalarla tehdit × maruziyet (nüfus, bina) × erişim",
        "area": "Yangının ulaştığı alan (ha)", "in_pop": "Bu alandaki nüfus", "in_bld": "Bu alandaki bina",
        "active": "Sıcak nokta (son 12 saat)", "active_sc": "Cephe noktası (son 12 saat)",
        "all_pop": "Bölge nüfusu", "all_bld": "Bölgedeki bina", "scoopers": "Su alan uçak", "helis": "Kovalı helikopter",
        "burnt": "yangın ulaştı", "hot": "aktif sıcak nokta", "hot_sc": "yangın cephesi", "target": "hava aracı hedefi",
        "water": "su noktası", "effis": "EFFIS son sınır",
        "no_front": "Bu karar anında tehdit altında maruz hücre yok.",
        "threat": "tehdit", "buildings_c": "bina", "fire_col": "Yangın", "reached_at": "ulaştı T+{h}",
        "air": "Söndürme hava araçları", "night": "Gece: hava araçları yerde. Görevler gün ışığında başlar.",
        "no_task": "Bu karar anı için atanmış görev yok.", "scooper": "su alan uçak {n}", "helicopter": "helikopter {n}",
        "water_km": "Suya uzaklık (km)", "lph": "Litre/saat", "total": "Toplam su: {n} litre/saat.",
        "check": "Doğrulama", "check_note": "Olaydan sonra, gerçekleşen yayılımla ve bütün karar anları için hesaplandı; rapor "
                                              "anında bilinen bir bilgi değildir.",
        "measure": "Ölçüt", "pri": "Öncelikli plan", "alt": "Karşılaştırma",
        "v_auc": "Sonraki 24 saatte yanacak hücreleri ayırt etme (AUC); karşılaştırma: tüm tespitlere uzaklık",
        "v_useful": "Suyun tehdit altındaki maruz hücrelere giden payı; karşılaştırma: yalnız tehdit",
        "v_expo": "Maruziyet ağırlıklı su payı (sonradan eklenen ölçüt); karşılaştırma: yalnız tehdit",
        "v_dnbr": "Sentinel-2 yanık alanının EFFIS ile uyumu (F1)",
        "worse": "Bu yangında öncelikli plan, suyun tehdit altındaki maruz hücrelere giden payında yalnız tehdide bakan "
                 "yöntemden daha kötü.",
        "sources": "Veri: NASA FIRMS, EFFIS (JRC), Copernicus Sentinel-2, Meta HRSL, Microsoft, OpenStreetMap",
        "sources_scenario": "Veri: © ESA WorldCover project (Copernicus Sentinel 2021), NASA FIRMS ve EFFIS (ayar), Meta HRSL, "
                            "Microsoft, OpenStreetMap",
        "n": "kuzey", "ne": "kuzeydoğu", "e": "doğu", "se": "güneydoğu", "s": "güney", "sw": "güneybatı", "w": "batı",
        "nw": "kuzeybatı",
    },
    "en": {
        "prototype": "Decision support prototype. Not for operational use. Fire behaviour and suppression effect are not "
                     "modelled; aircraft parameters and fleet are illustrative.",
        "scenario": "Not a real fire. The fire spreads over burnable land as an ellipse driven by the wind. Slope, moisture and "
                    "suppression are ignored and there is no validation.",
        "assume": "Assumptions: wind blowing towards the {dir}, head spread rate {rate} km/h, ellipse length/width ratio {lb}.",
        "basis": "Priority basis: decision at T+{h}; threat from hotspots seen by then × exposure (people, buildings) × access",
        "area": "Area reached by fire (ha)", "in_pop": "Population in that area", "in_bld": "Buildings in that area",
        "active": "Hotspots (last 12 h)", "active_sc": "Front points (last 12 h)",
        "all_pop": "Population of the area", "all_bld": "Buildings of the area", "scoopers": "Scooper aircraft",
        "helis": "Bucket helicopters",
        "burnt": "reached by fire", "hot": "active hotspot", "hot_sc": "fire front", "target": "aircraft target",
        "water": "water source", "effis": "EFFIS final perimeter",
        "no_front": "No exposed cell is under threat at this decision time.",
        "threat": "threat", "buildings_c": "buildings", "fire_col": "Fire", "reached_at": "reached T+{h}",
        "air": "Firefighting aircraft", "night": "Night: aircraft are grounded. Tasks resume at daylight.",
        "no_task": "No task is assigned for this decision time.", "scooper": "scooper {n}", "helicopter": "helicopter {n}",
        "water_km": "Distance to water (km)", "lph": "Litres/hour", "total": "Total water: {n} litres/hour.",
        "check": "Validation", "check_note": "Computed after the event against the observed spread, over all decision times; it "
                                               "was not known at the report time.",
        "measure": "Measure", "pri": "Priority plan", "alt": "Comparison",
        "v_auc": "Separating cells that burn in the next 24 h (AUC); comparison: distance to all detections",
        "v_useful": "Share of water on threatened exposed cells; comparison: threat only",
        "v_expo": "Exposure-weighted water share (measure added afterwards); comparison: threat only",
        "v_dnbr": "Agreement of the Sentinel-2 burnt area with EFFIS (F1)",
        "worse": "In this fire the priority plan puts a smaller share of water on threatened exposed cells than the method that "
                 "looks at threat only.",
        "sources": "Data: NASA FIRMS, EFFIS (JRC), Copernicus Sentinel-2, Meta HRSL, Microsoft, OpenStreetMap",
        "sources_scenario": "Data: © ESA WorldCover project (Copernicus Sentinel 2021), NASA FIRMS and EFFIS (calibration), "
                            "Meta HRSL, Microsoft, OpenStreetMap",
        "n": "north", "ne": "north-east", "e": "east", "se": "south-east", "s": "south", "sw": "south-west", "w": "west",
        "nw": "north-west",
    },
}


def _normalize(v: list[float]) -> list[float]:
    """Pozitif değerlerin %99'luk dilimine bölünür, 0–1'de kırpılır (öncelik hesabıyla aynı ölçek)."""
    pos = [x for x in v if x > 0]
    ref = base._quantile(pos, 0.99) if pos else 0
    return [min(1.0, max(0.0, x / ref)) if ref else 0.0 for x in v]


def _km(a: tuple[float, float], b: tuple[float, float]) -> float:
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111.32


def summarize(meta: dict, fire: dict, t: float) -> dict:
    """T anında bilinenler. EFFIS son sınırı yangın sonrasının bilgisidir: yalnız son karar anında döner."""
    o, rows, times = fire["origin"], fire["cells"], fire["times"]
    snap = max(0, min(len(times) - 1, math.floor(t / fire["step_h"] + 1e-9)))
    pri, thr = fire["priority"][snap], fire["threat"][snap]
    pop, bld = _normalize([c["population"] or 0 for c in rows]), _normalize([c["footprint_m2"] or 0 for c in rows])
    burnt = [c["first_h"] is not None and c["first_h"] <= t for c in rows]
    order = sorted((i for i in range(len(rows)) if pri[i] > 0), key=lambda i: -pri[i])
    top = [{"rank": n + 1, "id": rows[i]["id"], "centre": _points(o, rows[i]["c"])[0], "score": pri[i] / 1000,
            "parts": [("threat", thr[i] / 1000), ("c_population", pop[i]), ("buildings_c", bld[i]),
                      ("c_access", rows[i]["c_access"])],
            "reached": rows[i]["first_h"] if burnt[i] else None} for n, i in enumerate(order[:TOP_N])]

    now = datetime.fromisoformat(meta["origin_utc"]) + timedelta(hours=t)
    lo, hi = fire["daylight_utc"]
    day = lo <= now.hour + now.minute / 60 < hi
    water = _points(o, fire["water"])
    sorties = []
    for ts, unit, kind, ci, lph, wi in fire["aircraft"].get("priority", []) if day else []:
        if ts == times[snap]:
            target = _points(o, rows[ci]["c"])[0]
            sorties.append({"kind": kind, "n": int(unit.split("-")[1]), "cell": rows[ci]["id"], "target": target,
                            "water": water[wi], "km": _km(water[wi], target), "lph": lph})
    active = [p for p, h in zip(_points(o, fire["hotspots"]), fire["hotspot_h"], strict=True) if t - ACTIVE_H <= h <= t]
    hit = [c for c, b in zip(rows, burnt, strict=True) if b]
    return {
        **base.identity(meta, t), "decision_h": times[snap], "day": day, "top": top, "sorties": sorties,
        "area_ha": len(hit) * CELL_HA, "in_pop": sum(c["population"] or 0 for c in hit),
        "in_bld": sum(c["n_buildings"] or 0 for c in hit), "n_active": len(active),
        "population": meta["population"], "buildings": meta["buildings_total"], "fleet": meta["aircraft"],
        "scenario": meta["scenario"], "validation": meta["validation"],
        "map": {"rings": [_points(o, c["ring"]) for c in rows], "values": [v / 1000 for v in pri], "burnt": burnt,
                "top": order[:MAP_N], "active": active,
                "perimeter": [_points(o, p) for p in fire["perimeter"]] if t >= times[-1] else []},
    }


# ---------- çizim ----------

def _map(pdf: base._Pdf, r: dict, s: dict) -> None:
    m, sc = r["map"], r["role"] == "scenario"
    f = base.Frame(pdf, [p for ring in m["rings"] for p in ring], 17)
    rings = [[f.xy(p) for p in ring] for ring in m["rings"]]
    vmax = max(m["values"], default=0) or 1
    pdf.set_line_width(0.05)
    pdf.set_draw_color(*RULE)
    for ring, v, burnt in zip(rings, m["values"], m["burnt"], strict=True):
        if burnt or v >= MIN_DRAWN:
            pdf.set_fill_color(*(BURNT if burnt else base.ramp(v / vmax)))
            pdf.polygon(ring, style="DF")
    pdf.set_line_width(0.2)
    pdf.rect(f.left, f.top, f.w, f.h)
    with pdf.rect_clip(f.left, f.top, f.w, f.h):   # su noktası veya sınır çerçeve dışına taşabilir
        pdf.set_fill_color(*HOT)
        for p in m["active"]:
            pdf.circle(*f.xy(p), 0.4, style="F")
        pdf.set_draw_color(*INK)
        pdf.set_line_width(0.35)
        for ring in m["perimeter"]:
            pdf.polygon([f.xy(p) for p in ring], style="D")
        pdf.set_draw_color(*BLUE)
        pdf.set_fill_color(*BLUE)
        for x in r["sorties"]:
            pdf.line(*f.xy(x["water"]), *f.xy(x["target"]))
            pdf.circle(*f.xy(x["water"]), 0.7, style="F")
    base.mark_top(pdf, [rings[i] for i in m["top"]])
    pdf.set_draw_color(255, 255, 255)
    pdf.set_fill_color(*BLUE)
    for x in r["sorties"]:
        pdf.circle(*f.xy(x["target"]), 1.3, style="DF")

    y = f.top + f.h + 4
    base.ramp_legend(pdf, y, s)
    base.scale_and_north(pdf, f, y)
    # ikinci satır: haritada gerçekten bulunan işaretler
    x, y = pdf.l_margin, y + 6
    items = [("burnt", BURNT, "box", any(m["burnt"])), ("hot_sc" if sc else "hot", HOT, "dot", m["active"]),
             ("target", BLUE, "big", r["sorties"]), ("water", BLUE, "dot", r["sorties"]), ("effis", INK, "line", m["perimeter"])]
    pdf.set_font("HG", "", 8)
    pdf.set_text_color(*MUTED)
    for key, color, shape, shown in items:
        if not shown:
            continue
        pdf.set_fill_color(*color)
        pdf.set_draw_color(*color)
        if shape == "box":
            pdf.rect(x, y, 3, 3, style="F")
        elif shape == "line":
            pdf.line(x, y + 1.5, x + 3, y + 1.5)
        else:
            pdf.circle(x + 1.5, y + 1.5, 1.3 if shape == "big" else 0.6, style="F")
        pdf.text(x + 4.5, y + 2.6, s[key])
        x += pdf.get_string_width(s[key]) + 10
    pdf.set_xy(pdf.l_margin, y + 5)


def _priority(pdf: base._Pdf, r: dict, s: dict, lang: str) -> None:
    if not r["top"]:
        pdf.text_block(s["no_front"])
        return
    body = [[str(c["rank"]), c["id"], f"{c['centre'][1]:.4f}, {c['centre'][0]:.4f}", _num(lang, c["score"], 2),
             ", ".join(f"{s[k]} {_num(lang, v, 2)}" for k, v in c["parts"]),
             s["reached_at"].format(h=_num(lang, c["reached"], 1)) if c["reached"] is not None else s["none"]]
            for c in r["top"]]
    pdf.rows(["#", s["cell"], s["coord"], s["score"], s["why"], s["fire_col"]], body, [7, 21, 31, 11, 82, 28], right={0, 3})


def _aircraft(pdf: base._Pdf, r: dict, s: dict, lang: str) -> None:
    if not r["day"] or not r["sorties"]:
        pdf.text_block(s["no_task" if r["day"] else "night"])
        return
    pdf.rows([s["unit"], s["cell"], s["coord"], s["water_km"], s["lph"]],
             [[s[x["kind"]].format(n=x["n"]), x["cell"], f"{x['target'][1]:.4f}, {x['target'][0]:.4f}",
               _num(lang, x["km"], 1), _num(lang, x["lph"])] for x in r["sorties"]], [44, 34, 38, 34, 30], right={3, 4})
    pdf.ln(2)
    pdf.text_block(s["total"].format(n=_num(lang, sum(x["lph"] for x in r["sorties"]))))


def _validation(pdf: base._Pdf, v: dict, s: dict, lang: str) -> None:
    def pct(x: float | None) -> str:
        return "–" if x is None else f"%{_num(lang, 100 * x)}" if lang == "tr" else f"{_num(lang, 100 * x)}%"

    useful, expo = v["useful_share"] or {}, v["exposure_share"] or {}
    pdf.text_block(s["check_note"], color=MUTED)
    pdf.rows([s["measure"], s["pri"], s["alt"]], [
        [s["v_auc"], _num(lang, v["auc_threat"], 2), _num(lang, v["auc_baseline"], 2)],
        [s["v_useful"], pct(useful.get("priority")), pct(useful.get("threat_only"))],
        [s["v_expo"], _num(lang, expo.get("priority"), 3), _num(lang, expo.get("threat_only"), 3)],
        [s["v_dnbr"], _num(lang, v["dnbr_f1"], 2), s["none"]]], [124, 28, 28], right={1, 2})
    pdf.ln(2)
    if useful and useful["priority"] < useful["threat_only"]:
        pdf.text_block(s["worse"])


def render(r: dict, lang: str) -> bytes:
    """Yangın özeti → A4 PDF."""
    s = {**base.T[lang], **T[lang]}
    lines, sc = [s["basis"].format(h=_num(lang, r["decision_h"]))], r["scenario"]
    if sc:
        rate = sc.get("r_head_m_per_h")
        lines.insert(0, s["assume"].format(dir=s[COMPASS[round(sc["wind_to_deg"] % 360 / 45) % 8]],
                                           rate=_num(lang, rate / 1000 if rate else None, 2), lb=_num(lang, sc.get("lb"), 1)))
    pdf = base.open_report(r, s, lang, lines)
    pdf.heading(s["summary"], 40)
    base.figures(pdf, [
        (s["area"], _num(lang, r["area_ha"])), (s["in_pop"], _num(lang, r["in_pop"])), (s["in_bld"], _num(lang, r["in_bld"])),
        (s["active_sc" if sc else "active"], _num(lang, r["n_active"])),
        (s["all_pop"], _num(lang, r["population"])), (s["all_bld"], _num(lang, r["buildings"])),
        (s["scoopers"], str(r["fleet"].get("scooper", 0))), (s["helis"], str(r["fleet"].get("helicopter", 0)))])
    pdf.heading(s["map"], 90)
    if r["top"]:
        pdf.text_block(s["map_note"], 8, MUTED)
    _map(pdf, r, s)
    pdf.add_page()
    pdf.heading(s["priority"], 50)
    _priority(pdf, r, s, lang)
    pdf.heading(s["air"], 45)
    _aircraft(pdf, r, s, lang)
    if r["validation"]:
        pdf.heading(s["check"], 60)
        _validation(pdf, r["validation"], s, lang)
    pdf.ln(2)
    pdf.text_block(s["sources_scenario" if sc else "sources"], 7.5, MUTED)
    return bytes(pdf.output())
