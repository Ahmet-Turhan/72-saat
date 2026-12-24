"""Koordinatör için PDF özet raporu: panel verisinden (data/panel) hesaplanır, fpdf2 ile çizilir.

`summarize` panelin T anındaki durumunu hesaplar (web/src/data.ts ile aynı kurallar), `render` bunu PDF'e döker.
"""

from __future__ import annotations

import math
from collections import Counter
from datetime import datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from statistics import median
from zoneinfo import ZoneInfo

from fpdf import FPDF
from fpdf.enums import XPos, YPos
from fpdf.fonts import FontFace

FONT = Path(__file__).parent / "fonts/HostGrotesk-wght.ttf"
TOP_N, MAP_N, NEXT_TRIPS = 12, 10, 3
CLASS_KEYS = ["no_damage", "minor", "major", "destroyed"]

T = {
    "tr": {
        "title": "72 saat – durum raporu", "local": "Türkiye saati", "at": "Rapor anı", "event": "Olay",
        "prototype": "Karar destek prototipi. Operasyonel kullanım için değildir; planlar önceden hesaplanmıştır.",
        "scenario_tag": "TATBİKAT SENARYOSU",
        "scenario": "Gerçek bir olay değil. Sarsıntı, 1957 Fethiye depremlerinin USGS model haritasından; bina, nüfus ve "
                    "yollar bugünkü veriden. Hasar katmanı ve doğrulama yoktur.",
        "hard_case": "Zor vaka: uydu görüntülerinin hizalaması bu bölgede çoğu yerde güvenilmez. Hasar sonuçlarını "
                     "temkinli kullanın.",
        "basis_pre": "Öncelik dayanağı: uydu öncesi ön tahmin (sarsıntı × nüfus × bina × erişim)",
        "basis_post": "Öncelik dayanağı: uydu görüntüsünden hasar × nüfus × erişim",
        "summary": "Özet", "population": "Nüfus", "buildings": "Bina", "cells": "Hücre (250 m)",
        "exp_damaged": "Beklenen hasarlı bina", "drones": "İHA", "teams": "Kara ekibi",
        "seen": "İHA'nın gözlediği hücre", "reached": "Ekibin vardığı hücre",
        "map": "Öncelik haritası", "map_note": f"Numaralar ilk {MAP_N} hücrenin sırasıdır.",
        "low": "düşük", "high": "yüksek", "launch": "kalkış noktası",
        "damage": "Bina hasarı", "damage_wait": "Uydu hasar katmanı bu anda henüz yok; T+{h} saatte devreye girer "
                                             "({when}). Bu ana kadar bina hasarı bilinmiyor.",
        "damage_scenario": "Senaryoda uydu görüntüsü ve hasar katmanı yok.",
        "no_damage": "hasarsız", "minor": "az hasarlı", "major": "ağır hasarlı", "destroyed": "yıkılmış",
        "no_image": "görüntü yok",
        "flagged": "Hasarlı kararı verilen bina (karar eşiğine göre): {n}. Bu sayı sınıf sayılarından ayrı hesaplanır.",
        "damage_note": "Bunlar model tahminidir, sayım değildir. Türkiye'de Copernicus EMS ile uyum sınırlıdır; model hasarı "
                       "kaçırabilir veya fazla gösterebilir. Karardan önce sahada ya da İHA ile doğrulayın.",
        "priority": "Öncelik sırası", "cell": "Hücre", "coord": "Enlem, boylam", "score": "Skor",
        "why": "Neden (bileşen, 0–1)", "unc": "Belirsizlik", "status": "Durum",
        "c_damage": "hasar", "c_population": "nüfus", "c_access": "erişim", "cpre_shaking": "sarsıntı",
        "cpre_population": "nüfus", "cpre_buildings": "bina", "cpre_access": "erişim",
        "st_team": "Ekip vardı T+{h}", "st_drone": "İHA gördü T+{h}", "st_pending": "Bekliyor",
        "plan": "İHA ve ekip planı", "unit": "Birim", "now": "Şu an", "done": "Biten hücre", "next": "Sıradaki görev (ekipte: hücre ve varış saati)",
        "drone_id": "İHA {n}", "team_id": "Ekip {n}", "waiting": "henüz başlamadı", "flying": "uçuşta",
        "ground": "yerde", "finished": "görev bitti", "moving": "yolda", "working": "arama yapıyor", "idle": "boşta",
        "flight": "T+{a} kalkış, T+{b} dönüş, {n} hücre", "trip": "{cell} T+{h}", "none": "–",
        "sim": "Simülasyon karşılaştırması",
        "sim_note": "Önemli hücrelerin ilk gözlenme süresi (öncelik × belirsizlik ağırlıklı ortalama, saat), {n} tekrar. "
                    "Her nokta bir tekrardır; çizgi medyandır.",
        "optimized": "Optimize", "baseline": "Basit yöntem", "method": "Yöntem", "drone_med": "İlk gözlem, medyan",
        "range": "%5–95 aralığı", "team_med": "Ekip varışı, medyan",
        "better": "Optimize planın daha erken gözlem sağladığı tekrarların payı: {p}.",
        "sources": "Veri: Copernicus EMS, USGS, Maxar, Meta HRSL, Microsoft, OpenStreetMap",
        "sources_scenario": "Veri: USGS, Meta HRSL, Microsoft, OpenStreetMap", "hours": "sa", "page": "Sayfa",
    },
    "en": {
        "title": "72 hours – situation report", "local": "Türkiye time", "at": "Report time", "event": "Event",
        "prototype": "Decision support prototype. Not for operational use; plans are precomputed.",
        "scenario_tag": "DRILL SCENARIO",
        "scenario": "Not a real event. Shaking comes from the USGS model map of the 1957 Fethiye earthquakes; buildings, "
                    "population and roads are today's. There is no damage layer and no validation.",
        "hard_case": "Hard case: satellite image alignment is unreliable in most of this area. Use the damage results "
                     "with caution.",
        "basis_pre": "Priority basis: pre-imagery estimate (shaking × population × buildings × access)",
        "basis_post": "Priority basis: damage from satellite imagery × population × access",
        "summary": "Summary", "population": "Population", "buildings": "Buildings", "cells": "Cells (250 m)",
        "exp_damaged": "Expected damaged buildings", "drones": "Drones", "teams": "Ground teams",
        "seen": "Cells seen by drone", "reached": "Cells reached by team",
        "map": "Priority map", "map_note": f"Numbers give the rank of the top {MAP_N} cells.",
        "low": "low", "high": "high", "launch": "launch point",
        "damage": "Building damage", "damage_wait": "There is no satellite damage layer yet at this time; it arrives at "
                                                    "T+{h} hours ({when}). Building damage is unknown until then.",
        "damage_scenario": "A scenario has no satellite imagery and no damage layer.",
        "no_damage": "no damage", "minor": "minor", "major": "major", "destroyed": "destroyed", "no_image": "no imagery",
        "flagged": "Buildings called damaged (by the decision threshold): {n}. This is computed separately from the classes.",
        "damage_note": "These are model estimates, not counts. Agreement with Copernicus EMS in Türkiye is limited; the model "
                       "can miss or overstate damage. Verify on site or by drone before deciding.",
        "priority": "Priority order", "cell": "Cell", "coord": "Lat, lon", "score": "Score",
        "why": "Why (component, 0–1)", "unc": "Uncertainty", "status": "Status",
        "c_damage": "damage", "c_population": "population", "c_access": "access", "cpre_shaking": "shaking",
        "cpre_population": "population", "cpre_buildings": "buildings", "cpre_access": "access",
        "st_team": "Team arrived T+{h}", "st_drone": "Drone saw T+{h}", "st_pending": "Pending",
        "plan": "Drone and team plan", "unit": "Unit", "now": "Now", "done": "Cells done", "next": "Next task (teams: cell and arrival time)",
        "drone_id": "Drone {n}", "team_id": "Team {n}", "waiting": "not started", "flying": "flying",
        "ground": "on the ground", "finished": "finished", "moving": "on the move", "working": "searching", "idle": "idle",
        "flight": "T+{a} take-off, T+{b} return, {n} cells", "trip": "{cell} T+{h}", "none": "–",
        "sim": "Simulation comparison",
        "sim_note": "Time to first observation of important cells (priority × uncertainty weighted mean, hours), {n} runs. "
                    "Each dot is one run; the line is the median.",
        "optimized": "Optimised", "baseline": "Simple method", "method": "Method", "drone_med": "First observation, median",
        "range": "5–95% range", "team_med": "Team arrival, median",
        "better": "Share of runs in which the optimised plan observed earlier: {p}.",
        "sources": "Data: Copernicus EMS, USGS, Maxar, Meta HRSL, Microsoft, OpenStreetMap",
        "sources_scenario": "Data: USGS, Meta HRSL, Microsoft, OpenStreetMap", "hours": "h", "page": "Page",
    },
}


# ---------- özet (dilden bağımsız) ----------

def _points(origin: list[float], flat: list[int]) -> list[tuple[float, float]]:
    """1e-6 derece tamsayı ofsetler → (boylam, enlem)."""
    return [(origin[0] + flat[i] / 1e6, origin[1] + flat[i + 1] / 1e6) for i in range(0, len(flat), 2)]


def _first_times(plan: dict) -> tuple[dict[int, float], dict[int, float]]:
    """Hücre → İHA'nın ilk gözlemi ve ekibin ilk varışı (saat)."""
    seen: dict[int, float] = {}
    reached: dict[int, float] = {}
    for f in plan["flights"]:
        for ci, _, _, end in f["visits"]:
            seen[ci] = min(end, seen.get(ci, math.inf))
    for tr in plan["trips"]:
        reached[tr["cell"]] = min(tr["arrive"], reached.get(tr["cell"], math.inf))
    return seen, reached


def _drone_row(i: int, flights: list[dict], meta: dict, t: float) -> dict:
    flights = sorted(flights, key=lambda f: f["start"])
    flying = any(f["start"] <= t <= f["end"] for f in flights)
    nxt = next((f for f in flights if f["start"] > t), None)
    status = ("flying" if flying else "waiting" if t < meta["drones_from_h"] or not flights
              else "ground" if nxt else "finished")
    return {"id": i + 1, "status": status, "done": sum(v[3] <= t for f in flights for v in f["visits"]),
            "next": {"start": nxt["start"], "end": nxt["end"], "cells": len(nxt["visits"])} if nxt else None}


def _team_row(i: int, trips: list[dict], cells: list[dict], meta: dict, t: float) -> dict:
    trips = sorted(trips, key=lambda x: x["depart"])
    cur = next((x for x in trips if x["depart"] <= t < x["end"]), None)
    status = ("waiting" if t < meta["teams_from_h"] else "idle" if cur is None
              else "moving" if t < cur["arrive"] else "working")
    ahead = [x for x in trips if x["arrive"] > t][:NEXT_TRIPS]
    return {"id": i + 1, "status": status, "done": sum(x["arrive"] <= t for x in trips),
            "next": [{"cell": cells[x["cell"]]["id"], "arrive": x["arrive"]} for x in ahead]}


def _quantile(values: list[float], q: float) -> float:
    s = sorted(values)
    k = (len(s) - 1) * q
    lo = math.floor(k)
    return s[lo] + (s[min(lo + 1, len(s) - 1)] - s[lo]) * (k - lo)


def _simulation(sim: dict) -> dict:
    o, b = sim["optimized"]["verify_wmean_h"], sim["baseline"]["verify_wmean_h"]
    out = {"runs": len(o), "better": sum(x < y for x, y in zip(o, b, strict=True)) / len(o)}
    for m in ("optimized", "baseline"):
        v = sim[m]["verify_wmean_h"]
        out[m] = {"values": v, "median": median(v), "p5": _quantile(v, 0.05), "p95": _quantile(v, 0.95),
                  "team_median": median(sim[m]["team_wmean_h"])}
    return out


def identity(meta: dict, t: float) -> dict:
    """Başlıkta gereken bölge, olay ve saat bilgisi."""
    # eski veri paketinde görünen ad yok: teknik ad kullanılır
    label = meta.get("label") or meta["name"]
    return {"label": {"en": label, "tr": meta.get("label_tr") or label}, "role": meta["role"],
            "event": {"en": meta["event"], "tr": meta.get("event_tr") or meta["event"]},
            "t": t, "utc": datetime.fromisoformat(meta["origin_utc"]) + timedelta(hours=t)}


def summarize(meta: dict, cells: dict, buildings: dict, timeline: dict, simulation: dict, t: float) -> dict:
    """Seçilen T anında raporun bütün içeriği. Hasar katmanı gelmeden hiçbir hasar bilgisi dönmez."""
    layer_h = meta["damage_layer_h"]
    post = layer_h is not None and t >= layer_h
    rows, plan = cells["cells"], timeline["optimized"]
    seen, reached = _first_times(plan)
    value, comps = (("priority", ["c_damage", "c_population", "c_access"]) if post
                    else ("priority_pre", ["cpre_shaking", "cpre_population", "cpre_buildings", "cpre_access"]))
    order = sorted(range(len(rows)), key=lambda i: -(rows[i][value] or 0))

    def status(i: int) -> tuple[str, float | None]:
        if reached.get(i, math.inf) <= t:
            return "st_team", reached[i]
        if seen.get(i, math.inf) <= t:
            return "st_drone", seen[i]
        return "st_pending", None

    top = [{"rank": n + 1, "id": rows[i]["id"], "centre": _points(cells["origin"], rows[i]["c"])[0],
            "score": rows[i][value], "parts": [(k, rows[i][k]) for k in comps],
            # görüntü gelmeden belirsizlik katmanı da bilinmez
            "uncertainty": rows[i]["uncertainty"] if post else None, "status": status(i)}
           for n, i in enumerate(order[:TOP_N])]

    damage = None
    if post:
        n = Counter(buildings["cls"])
        counts = {k: n[j] for j, k in enumerate(CLASS_KEYS)}
        damage = {"counts": counts, "no_image": meta["buildings_total"] - sum(counts.values()),
                  "flagged": sum(f & 1 for f in buildings["flag"]), "expected": meta["exp_damaged"]}
    by = {k: [[x for x in plan[p] if x[k] == i] for i in range(meta[m])]
          for k, p, m in (("drone", "flights", "drones"), ("team", "trips", "teams"))}
    return {
        **identity(meta, t),
        "post": post, "damage_layer_h": layer_h,
        "damage_layer_utc": datetime.fromisoformat(meta["damage_layer_utc"]) if layer_h is not None else None,
        "population": meta["population"], "buildings": meta["buildings_total"], "n_cells": len(rows),
        "n_seen": sum(h <= t for h in seen.values()), "n_reached": sum(h <= t for h in reached.values()),
        "drones": [_drone_row(i, f, meta, t) for i, f in enumerate(by["drone"])],
        "teams": [_team_row(i, x, rows, meta, t) for i, x in enumerate(by["team"])],
        "top": top, "damage": damage, "simulation": _simulation(simulation),
        "map": {"cells": [(_points(cells["origin"], c["ring"]), c[value] or 0) for c in rows],
                "top": order[:MAP_N], "launches": [_points(timeline["origin"], p)[0] for p in timeline["launches"]]},
    }


# ---------- çizim ----------

INK, MUTED, RULE = (24, 28, 33), (92, 99, 108), (205, 209, 214)
RAMP_LO, RAMP_HI = (238, 240, 242), (40, 50, 64)
BLUE, AMBER = (24, 104, 178), (201, 96, 0)
# açık zeminde: hasar arttıkça koyulaşan tek tonlu rampa
DAMAGE = {"no_damage": (208, 212, 218), "minor": (229, 160, 198), "major": (194, 66, 130), "destroyed": (104, 14, 66),
          "no_image": (255, 255, 255)}
W = 180  # yazı alanı genişliği (mm)


def _num(lang: str, v: float | None, nd: int = 0) -> str:
    if v is None or not math.isfinite(v):
        return "–"
    # paneldeki Intl biçimi gibi: 0,955 → 0,96 (Python'un kendi biçimi 0,95 verir)
    s = f"{Decimal(str(v)).quantize(Decimal(1).scaleb(-nd), ROUND_HALF_UP):,}"
    return s.translate(str.maketrans(",.", ".,")) if lang == "tr" else s


def _when(d: datetime, s: dict) -> str:
    return f"{d.astimezone(ZoneInfo('Europe/Istanbul')):%Y-%m-%d %H:%M} {s['local']}, {d:%Y-%m-%d %H:%M} UTC"


class _Pdf(FPDF):
    def __init__(self, foot: str, page: str):
        super().__init__(format="A4")
        self.foot, self.page_word = foot, page
        self.add_font("HG", "", FONT, variations={"wght": 400})
        self.add_font("HG", "B", FONT, variations={"wght": 650})
        self.set_margins(15, 15)
        self.c_margin = 0
        self.set_auto_page_break(True, 18)

    def footer(self) -> None:
        self.set_y(-12)
        self.set_font("HG", "", 7.5)
        self.set_text_color(*MUTED)
        self.cell(W - 30, 4, self.foot)
        self.cell(30, 4, f"{self.page_word} {self.page_no()}/{{nb}}", align="R")

    def text_block(self, s: str, size: float = 9, color=INK, style: str = "", after: float = 1.5) -> None:
        self.set_font("HG", style, size)
        self.set_text_color(*color)
        self.multi_cell(W, size * 0.48, s, new_x=XPos.LMARGIN, new_y=YPos.NEXT, align="L")
        self.ln(after)

    def heading(self, s: str, need: float) -> None:
        """Bölüm başlığı; içeriğin ilk parçası sayfaya sığmıyorsa yeni sayfa açar."""
        if self.get_y() + need > self.page_break_trigger:
            self.add_page()
        elif self.get_y() > 20:
            self.ln(4)
        self.text_block(s, 13, style="B", after=1)

    def rows(self, head: list[str], body: list[list[str]], widths: list[float], right: set[int] = frozenset()) -> None:
        self.set_font("HG", "", 8)
        self.set_text_color(*INK)
        self.set_draw_color(*RULE)
        self.set_line_width(0.2)
        self.set_fill_color(255, 255, 255)   # tablo, önceki çizimin dolgu rengini devralır
        with self.table(col_widths=widths, width=W, line_height=4, padding=(0.9, 1), borders_layout="HORIZONTAL_LINES",
                        align="L", text_align=tuple("RIGHT" if i in right else "LEFT" for i in range(len(widths))),
                        headings_style=FontFace(emphasis="BOLD", color=MUTED)) as tb:
            for r in [head, *body]:
                tb.row(r)


def _summary(pdf: _Pdf, r: dict, s: dict, lang: str) -> None:
    figures(pdf, [
        (s["population"], _num(lang, r["population"])), (s["buildings"], _num(lang, r["buildings"])),
        (s["cells"], _num(lang, r["n_cells"])),
        (s["exp_damaged"], _num(lang, r["damage"]["expected"] if r["damage"] else None)),
        (s["drones"], str(len(r["drones"]))), (s["teams"], str(len(r["teams"]))),
        (s["seen"], _num(lang, r["n_seen"])), (s["reached"], _num(lang, r["n_reached"]))])


def figures(pdf: _Pdf, items: list[tuple[str, str]]) -> None:
    """Dörderli iki sıra: büyük sayı ve altında adı."""
    y0, w = pdf.get_y(), W / 4
    for i, (label, val) in enumerate(items):
        x, y = pdf.l_margin + (i % 4) * w, y0 + (i // 4) * 13
        pdf.set_xy(x, y)
        pdf.set_font("HG", "B", 14)
        pdf.set_text_color(*INK)
        pdf.cell(w, 6, val)
        pdf.set_xy(x, y + 6)
        pdf.set_font("HG", "", 8)
        pdf.set_text_color(*MUTED)
        pdf.cell(w, 4, label)
    pdf.set_xy(pdf.l_margin, y0 + 26)


LABEL_W, LABEL_H = 4.4, 3.4


def _label_spots(centres: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Her merkez için, diğer etiketlere ve işaretli hücrelere binmeyen en yakın etiket yeri."""
    placed: list[tuple[float, float]] = []
    for cx, cy in centres:
        spots = [(cx + d * math.cos(a * math.pi / 8), cy + d * math.sin(a * math.pi / 8))
                 for d in (5, 7, 9, 12, 15, 18, 22) for a in range(16)]
        placed.append(next((p for p in spots
                            if all(abs(p[0] - q[0]) > LABEL_W + 0.4 or abs(p[1] - q[1]) > LABEL_H + 0.4 for q in placed)
                            and all(abs(p[0] - q[0]) > LABEL_W / 2 + 1.3 or abs(p[1] - q[1]) > LABEL_H / 2 + 1.3
                                    for q in centres)), spots[0]))
    return placed


class Frame:
    """Harita çerçevesi: (boylam, enlem) → sayfa (mm). Kalan yüksekliğe sığacak ölçeği seçer."""

    def __init__(self, pdf: _Pdf, pts: list[tuple[float, float]], reserve: float):
        self.x0, x1 = min(p[0] for p in pts), max(p[0] for p in pts)
        y0, self.y1 = min(p[1] for p in pts), max(p[1] for p in pts)
        self.kx = math.cos(math.radians((y0 + self.y1) / 2))  # enlemde boylam kısalması
        self.top = pdf.get_y()
        self.k = min(W / max((x1 - self.x0) * self.kx, 1e-9),
                     (pdf.page_break_trigger - self.top - reserve) / max(self.y1 - y0, 1e-9))  # mm / derece
        self.w, self.h = (x1 - self.x0) * self.kx * self.k, (self.y1 - y0) * self.k
        self.left = pdf.l_margin + (W - self.w) / 2

    def xy(self, p: tuple[float, float]) -> tuple[float, float]:
        return self.left + (p[0] - self.x0) * self.kx * self.k, self.top + (self.y1 - p[1]) * self.k


def ramp(v: float) -> tuple[int, ...]:
    return tuple(round(a + (b - a) * v) for a, b in zip(RAMP_LO, RAMP_HI, strict=True))


def mark_top(pdf: _Pdf, rings: list[list[tuple[float, float]]]) -> None:
    """İlk sıradaki hücreler: turuncu çerçeve ve sıra numarası (sayfa koordinatında)."""
    pdf.set_line_width(0.5)
    pdf.set_draw_color(*AMBER)
    for ring in rings:
        pdf.polygon(ring, style="D")
    # numaralar: komşu hücrelerde üst üste binmesin diye yanına çekilir ve ince çizgiyle bağlanır
    pdf.set_font("HG", "B", 7)
    pdf.set_line_width(0.25)
    pdf.set_text_color(*INK)
    centres = [(sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r)) for r in rings]
    for n, (c, (lx, ly)) in enumerate(zip(centres, _label_spots(centres), strict=True), 1):
        pdf.line(*c, lx, ly)
        pdf.set_fill_color(255, 255, 255)
        pdf.rect(lx - LABEL_W / 2, ly - LABEL_H / 2, LABEL_W, LABEL_H, style="DF")
        pdf.set_xy(lx - LABEL_W / 2, ly - LABEL_H / 2)
        pdf.cell(LABEL_W, LABEL_H, str(n), align="C")
    pdf.set_line_width(0.2)


def ramp_legend(pdf: _Pdf, y: float, s: dict) -> float:
    """Düşük–yüksek rampası; sonraki açıklamanın x konumunu döner."""
    pdf.set_font("HG", "", 8)
    pdf.set_text_color(*MUTED)
    x = pdf.l_margin
    pdf.text(x, y + 2.6, s["low"])
    x += pdf.get_string_width(s["low"]) + 2
    for j in range(20):
        pdf.set_fill_color(*ramp(j / 19))
        pdf.rect(x + j * 1.5, y, 1.55, 3, style="F")
    x += 32
    pdf.text(x, y + 2.6, s["high"])
    return x + pdf.get_string_width(s["high"]) + 8


def scale_and_north(pdf: _Pdf, frame: Frame, y: float) -> None:
    mm_km = frame.k / 111.32
    km = next((c for c in (10, 5, 2, 1, 0.5) if c * mm_km <= 40), 0.5)
    x1 = pdf.l_margin + W - 8
    pdf.set_draw_color(*INK)
    pdf.set_line_width(0.4)
    pdf.line(x1 - km * mm_km, y + 1.5, x1, y + 1.5)
    label = f"{km:g} km"
    pdf.text(x1 - km * mm_km - pdf.get_string_width(label) - 1.5, y + 2.6, label)
    pdf.set_fill_color(*INK)
    pdf.polygon([(x1 + 6, y - 1), (x1 + 7.3, y + 3), (x1 + 6, y + 2.2), (x1 + 4.7, y + 3)], style="F")


def _map(pdf: _Pdf, r: dict, s: dict) -> None:
    m = r["map"]
    f = Frame(pdf, [p for ring, _ in m["cells"] for p in ring] + m["launches"], 11)
    vmax = max((v for _, v in m["cells"]), default=0) or 1
    pdf.set_line_width(0.05)
    pdf.set_draw_color(*RULE)
    for ring, v in m["cells"]:
        pdf.set_fill_color(*ramp(v / vmax))
        pdf.polygon([f.xy(p) for p in ring], style="DF")
    mark_top(pdf, [[f.xy(p) for p in m["cells"][i][0]] for i in m["top"]])
    pdf.set_fill_color(*BLUE)
    pdf.set_draw_color(255, 255, 255)
    for p in m["launches"]:
        x, y = f.xy(p)
        pdf.polygon([(x, y - 2), (x + 1.8, y + 1.3), (x - 1.8, y + 1.3)], style="DF")
    y = f.top + f.h + 4
    x = ramp_legend(pdf, y, s)
    pdf.set_fill_color(*BLUE)
    pdf.polygon([(x, y), (x + 1.6, y + 3), (x - 1.6, y + 3)], style="F")
    pdf.text(x + 3, y + 2.6, s["launch"])
    scale_and_north(pdf, f, y)
    pdf.set_xy(pdf.l_margin, y + 5)


def _damage(pdf: _Pdf, r: dict, s: dict, lang: str) -> None:
    if not r["damage"]:
        if r["damage_layer_h"] is None:
            pdf.text_block(s["damage_scenario"])
        else:
            pdf.text_block(s["damage_wait"].format(h=_num(lang, r["damage_layer_h"], 1), when=_when(r["damage_layer_utc"], s)))
        return
    d = r["damage"]
    data = [*d["counts"].items(), ("no_image", d["no_image"])]
    top = max(v for _, v in data) or 1
    for k, v in data:
        y = pdf.get_y()
        pdf.set_font("HG", "", 9)
        pdf.set_text_color(*INK)
        pdf.cell(32, 5, s[k])
        w = max(110 * v / top, 0.3)
        pdf.set_fill_color(*DAMAGE[k])
        pdf.set_draw_color(*MUTED)
        pdf.set_line_width(0.15)
        pdf.rect(pdf.l_margin + 32, y + 0.8, w, 3.4, style="DF")
        pdf.set_xy(pdf.l_margin + 32 + w + 2, y)
        pdf.cell(30, 5, _num(lang, v), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(1.5)
    pdf.text_block(s["flagged"].format(n=_num(lang, d["flagged"])))
    pdf.text_block(s["damage_note"], color=MUTED)


def _priority(pdf: _Pdf, r: dict, s: dict, lang: str) -> None:
    body = []
    for c in r["top"]:
        key, h = c["status"]
        lon, lat = c["centre"]
        body.append([str(c["rank"]), c["id"], f"{lat:.4f}, {lon:.4f}", _num(lang, c["score"], 2),
                     ", ".join(f"{s[k]} {_num(lang, v, 2)}" for k, v in c["parts"]),
                     *([_num(lang, c["uncertainty"], 2)] if r["post"] else []), s[key].format(h=_num(lang, h, 1))])
    # görüntü öncesi belirsizlik bilinmez: sütun yerine dördüncü bileşene yer kalır
    pdf.rows(["#", s["cell"], s["coord"], s["score"], s["why"], *([s["unc"]] if r["post"] else []), s["status"]], body,
             [7, 21, 28, 10.5, 64.5, 19, 30] if r["post"] else [7, 21, 31, 11, 78, 32], right={0, 3, 5} if r["post"] else {0, 3})


def _plan(pdf: _Pdf, r: dict, s: dict, lang: str) -> None:
    body = []
    for d in r["drones"]:
        n = d["next"]
        body.append([s["drone_id"].format(n=d["id"]), s[d["status"]], str(d["done"]),
                     s["flight"].format(a=_num(lang, n["start"], 1), b=_num(lang, n["end"], 1), n=n["cells"]) if n else s["none"]])
    for d in r["teams"]:
        nxt = ", ".join(s["trip"].format(cell=x["cell"], h=_num(lang, x["arrive"], 1)) for x in d["next"])
        body.append([s["team_id"].format(n=d["id"]), s[d["status"]], str(d["done"]), nxt or s["none"]])
    pdf.rows([s["unit"], s["now"], s["done"], s["next"]], body, [18, 28, 20, 114], right={2})


def _sim(pdf: _Pdf, r: dict, s: dict, lang: str) -> None:
    q = r["simulation"]
    pdf.text_block(s["sim_note"].format(n=q["runs"]), color=MUTED)
    vals = q["optimized"]["values"] + q["baseline"]["values"]
    lo, hi = math.floor(min(vals)), math.ceil(max(vals))
    hi = max(hi, lo + 1)
    x0, w, y0 = pdf.l_margin + 32, W - 36, pdf.get_y()

    def x(v: float) -> float:
        return x0 + (v - lo) / (hi - lo) * w

    for i, (m, col) in enumerate((("optimized", INK), ("baseline", (140, 147, 156)))):
        y = y0 + 4 + i * 9
        pdf.set_font("HG", "", 9)
        pdf.set_text_color(*INK)
        pdf.text(pdf.l_margin, y + 1, s[m])
        pdf.set_line_width(0.15)
        pdf.set_draw_color(*RULE)
        pdf.line(x0, y, x0 + w, y)
        pdf.set_fill_color(*col)
        pdf.set_draw_color(255, 255, 255)
        for v in q[m]["values"]:
            pdf.circle(x(v), y, 1.1, style="DF")
        pdf.set_draw_color(*AMBER)
        pdf.set_line_width(0.6)
        pdf.line(x(q[m]["median"]), y - 3, x(q[m]["median"]), y + 3)
    pdf.set_font("HG", "", 7.5)
    pdf.set_text_color(*MUTED)
    step = max(1, math.ceil((hi - lo) / 10))
    for v in range(lo, hi + 1, step):
        pdf.text(x(v) - pdf.get_string_width(str(v)) / 2, y0 + 21, str(v))
    pdf.set_xy(pdf.l_margin, y0 + 24)
    h = s["hours"]
    pdf.rows([s["method"], s["drone_med"], s["range"], s["team_med"]],
             [[s[m], f"{_num(lang, q[m]['median'], 1)} {h}", f"{_num(lang, q[m]['p5'], 1)}–{_num(lang, q[m]['p95'], 1)} {h}",
               f"{_num(lang, q[m]['team_median'], 1)} {h}"] for m in ("optimized", "baseline")],
             [45, 45, 45, 45], right={1, 2, 3})
    pdf.ln(2)
    pct = round(100 * q["better"])
    pdf.text_block(s["better"].format(p=f"%{pct}" if lang == "tr" else f"{pct}%"))


def open_report(r: dict, s: dict, lang: str, lines: list[str]) -> _Pdf:
    """Yeni PDF ve başlık bölümü: bölge, senaryo etiketi, olay, rapor anı, ek satırlar."""
    at, label = f"T+{_num(lang, r['t'], 1)}", r["label"][lang]
    pdf = _Pdf(f"{s['title']}, {label}, {at}", s["page"])
    pdf.set_title(f"{s['title']}: {label} {at}")
    pdf.set_lang(lang)
    pdf.add_page()
    pdf.text_block(s["title"], 9.5, MUTED, after=0.5)
    pdf.text_block(label, 22, style="B", after=1)
    if r["role"] == "scenario":
        pdf.set_fill_color(*AMBER)
        pdf.set_text_color(255, 255, 255)
        pdf.set_font("HG", "B", 10)
        pdf.cell(pdf.get_string_width(s["scenario_tag"]) + 6, 6.5, s["scenario_tag"], fill=True, align="C",
                 new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        pdf.ln(1.5)
        pdf.text_block(s["scenario"])
    pdf.text_block(f"{s['event']}: {r['event'][lang]}", after=0.5)
    pdf.text_block(f"{s['at']}: {at} ({_when(r['utc'], s)})", style="B", after=0.5)
    for line in lines:
        pdf.text_block(line, after=0.5)
    pdf.text_block(s["prototype"], 8, MUTED)
    return pdf


def render(r: dict, lang: str) -> bytes:
    """Özet → A4 PDF."""
    s = T[lang]
    lines = [s["basis_post" if r["post"] else "basis_pre"]]
    if r["role"] == "hard_case":
        lines.append(s["hard_case"])
    pdf = open_report(r, s, lang, lines)
    pdf.heading(s["summary"], 40)
    _summary(pdf, r, s, lang)
    pdf.heading(s["map"], 90)
    pdf.text_block(s["map_note"], 8, MUTED)
    _map(pdf, r, s)
    pdf.add_page()
    pdf.heading(s["damage"], 40)
    _damage(pdf, r, s, lang)
    pdf.heading(s["priority"], 50)
    _priority(pdf, r, s, lang)
    pdf.heading(s["plan"], 50)
    _plan(pdf, r, s, lang)
    pdf.heading(s["sim"], 75)
    _sim(pdf, r, s, lang)
    pdf.text_block(s["sources_scenario" if r["role"] == "scenario" else "sources"], 7.5, MUTED)
    return bytes(pdf.output())
