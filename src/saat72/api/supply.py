"""Su, itfaiye ve çıkış yolları: açık yollar üzerinden kaç km, hangi yoldan.

Yalnız harita bağlantısı ve uzunluk kullanılır; hız, yol genişliği, tek yön ve suyun alınabilirliği bilinmez, süre verilmez.
Su ve büyük yerleşim listesi `su.json` dosyasındadır (scripts/build_water.py). Görevlinin eklediği su noktaları veritabanında durur;
kaldırılan nokta silinmez, işaretlenir.
"""

from __future__ import annotations

import heapq
import json
import math
from collections import defaultdict
from functools import lru_cache
from itertools import pairwise
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import Field, StringConstraints

from saat72.api import incidents, roads
from saat72.api.incidents import BBOX, _db, _In, _now
from saat72.api.roads import KM, Pt, _dist, _inside

FILE = Path(__file__).with_name("su.json")
COST = (1.0, 1.15, 1.5)                             # ana, tali, sokak: tanker mümkünse büyük yoldan gider (kabul)
CELL = 0.01                                         # yol arama ızgarası, derece
SOURCE_KM = 25                                      # bakılan su ve itfaiye uzaklığı (kuş uçuşu)
REACH_KM = 0.3                                      # su, araç yoluna en çok bu kadar uzak olabilir
WIND_KM, AROUND_KM, AWAY_KM = 5.0, 1.0, 5.0         # tehlikeli alan: rüzgârın ittiği 5 km dilim ve yangının 1 km çevresi; varış yeri en az 5 km uzakta
AHEAD_KM, AHEAD_DEG = 15, 30                        # rüzgârın tam önündeki (±30°) yerler bu uzaklığa kadar varış yeri olamaz (kabul)
LIMIT = 45                                          # su ve itfaiye araması bu (ağırlıklı) km'de durur
DANGER = 5                                          # tehlikeli alandaki yol bu kat uzun sayılır (kabul)
CALM_KMH = 5
router = APIRouter(prefix="/api", tags=["supply"])

SCHEMA = """CREATE TABLE IF NOT EXISTS water_point (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL,
  created_at TEXT NOT NULL, removed_at TEXT)"""
MAX_POINTS = 500


@lru_cache(1)
def data() -> dict:
    return json.loads(FILE.read_text(encoding="utf-8"))


def _km(a: Pt, b: Pt) -> float:
    return math.hypot((a[0] - b[0]) * KM * math.cos(math.radians((a[1] + b[1]) / 2)), (a[1] - b[1]) * KM)


@lru_cache(1)
def _graph() -> tuple[list, list[float], dict]:
    """Araç yollarının komşuluğu, kenar uzunlukları (km) ve hangi ızgara karesinde hangi kenar var."""
    d = roads.network()
    adj: list[list[tuple[int, int]]] = [[] for _ in range(d["nodes"])]
    size, grid = [0.0] * len(d["edges"]), defaultdict(list)
    for i, e in enumerate(d["edges"]):
        if e[2]:
            continue
        size[i] = sum(_km(a, b) for a, b in pairwise(e[4]))
        adj[e[0]].append((e[1], i))
        adj[e[1]].append((e[0], i))
        xs, ys = [int(p[0] / CELL) for p in e[4]], [int(p[1] / CELL) for p in e[4]]
        for x in range(min(xs), max(xs) + 1):
            for y in range(min(ys), max(ys) + 1):
                grid[x, y].append(i)
    return adj, size, grid


def _snap(p: Pt, ok, far: float) -> tuple[float, int, float] | None:
    """`ok` kenarlar içinde noktaya en yakın yol: (uzaklık, kenar, kenarın başından km); `far` km'den uzaksa None."""
    edges, (_, size, grid) = roads.network()["edges"], _graph()
    cx, cy, step = int(p[0] / CELL), int(p[1] / CELL), CELL * KM * math.cos(math.radians(p[1]))
    best, seen = None, set()
    for r in range(int(far / step) + 2):
        if best and best[0] <= (r - 1) * step:      # bu halkadan sonrası daha uzak
            break
        for x in range(cx - r, cx + r + 1):
            for y in ((cy - r, cy + r) if abs(x - cx) < r else range(cy - r, cy + r + 1)):
                for i in grid.get((x, y), ()):
                    if i in seen:
                        continue
                    seen.add(i)
                    if ok(i):
                        q = min(_dist(p, a, b) for a, b in pairwise(edges[i][4]))
                        if q <= far and (best is None or q < best[0]):
                            best = (q, i)
    if best is None:
        return None
    q, i = best
    run = 0.0
    for a, b in pairwise(edges[i][4]):
        s = _km(a, b)
        if _dist(p, a, b) <= q + 1e-9:
            t = _along(p, a, b)
            return q, i, min(size[i], run + t * s)
        run += s
    return q, i, size[i]


def _along(p: Pt, a: Pt, b: Pt) -> float:
    k = math.cos(math.radians(p[1]))
    dx, dy = (b[0] - a[0]) * k, b[1] - a[1]
    n = dx * dx + dy * dy
    return max(0.0, min(1.0, ((p[0] - a[0]) * k * dx + (p[1] - a[1]) * dy) / n)) if n else 0.0


def _cut(i: int, a: float, b: float) -> list[Pt]:
    """Kenarın a. km'sinden b. km'sine kadar olan parçası (b < a ise ters yönde)."""
    if a > b:
        return _cut(i, b, a)[::-1]
    out, run = [], 0.0
    for p, q in pairwise(roads.network()["edges"][i][4]):
        s = _km(p, q)
        at = lambda t, p=p, q=q: (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)
        if run + s >= a and run <= b:
            for t in ([max(0.0, (a - run) / s)] if not out else []) + [min(1.0, (b - run) / s)] if s else []:
                out.append(at(t))
        run += s
    return out


class _Search:
    """Açık araç yollarında en kısa yol; `heavy` kenarın kaç kat uzun sayılacağı."""

    def __init__(self, gone: frozenset[int], starts: list[tuple[int, float]], heavy: dict[int, float] | None = None, until: set[int] | None = None, limit: float = math.inf):
        self.edges, (self.adj, self.size, _) = roads.network()["edges"], _graph()
        self.gone, self.heavy, self.starts = gone, heavy or {}, starts
        self.cost: dict[int, float] = {}
        self.via: dict[int, tuple[int, int]] = {}   # düğüm → (önceki düğüm, kenar); başlangıç kenarının başı -1, sonu -2
        self.first: dict[int, int] = {}             # düğüm → hangi başlangıçtan gelindi
        heap = []
        for k, (i, o) in enumerate(starts):
            heap += [(o * self.w(i), self.edges[i][0], -1, i, k), ((self.size[i] - o) * self.w(i), self.edges[i][1], -2, i, k)]
        heapq.heapify(heap)
        left = set(until) if until else None
        while heap:
            c, v, u, i, k = heapq.heappop(heap)
            if c > limit or left is not None and not left:
                break
            if v in self.cost:
                continue
            self.cost[v], self.via[v], self.first[v] = c, (u, i), k
            if left:
                left.discard(v)
            for x, j in self.adj[v]:
                if x not in self.cost and j not in gone:
                    heapq.heappush(heap, (c + self.size[j] * self.w(j), x, v, j, k))

    def w(self, i: int) -> float:
        return COST[self.edges[i][5]] * self.heavy.get(i, 1.0)

    def ok(self, i: int) -> bool:
        return i not in self.gone and self.edges[i][0] in self.cost and self.edges[i][1] in self.cost

    def route(self, i: int, o: float) -> dict:
        """Başlangıçtan i kenarının o. km'sine giden yol: uzunluk, geçilen adlı yollar, çizgi."""
        ends = [(self.cost[self.edges[i][0]] + o * self.w(i), 0.0, self.edges[i][0]), (self.cost[self.edges[i][1]] + (self.size[i] - o) * self.w(i), self.size[i], self.edges[i][1])]
        same = [(abs(o - q) * self.w(i), k, q) for k, (j, q) in enumerate(self.starts) if j == i]
        if same and min(same)[0] <= min(ends)[0]:
            _, k, q = min(same)
            return self._pack([(i, q, o)], k)
        _, tip, v = min(ends)
        k, parts = self.first[v], [(i, tip, o)]     # (kenar, kaçıncı km'den, kaçıncı km'ye), sondan başa
        while self.via[v][0] >= 0:
            u, j = self.via[v]
            parts.append((j, 0.0, self.size[j]) if self.edges[j][0] == u else (j, self.size[j], 0.0))
            v = u
        u, j = self.via[v]
        return self._pack([(j, self.starts[k][1], 0.0 if u == -1 else self.size[j]), *parts[::-1]], k)

    def _pack(self, parts: list[tuple[int, float, float]], start: int) -> dict:
        names, line, run = roads.network()["names"], [], defaultdict(float)
        total = sum(abs(a - b) for _, a, b in parts)
        for i, a, b in parts:
            run[self.edges[i][3]] += abs(a - b)
            line += [p for p in _cut(i, a, b) if not line or p != line[-1]]
        big = [names[n] for n, km in run.items() if n and km >= max(0.3, total * 0.15)][:3]
        return {"km": round(total, 1), "roads": big, "line": [[round(x, 5), round(y, 5)] for x, y in line], "start": start}


def _hull(pts: list[Pt]) -> list[Pt]:
    pts = sorted(set(pts))
    if len(pts) < 3:
        return pts
    side = lambda a, b, c: (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    def half(q):
        h: list[Pt] = []
        for c in q:
            while len(h) > 1 and side(h[-2], h[-1], c) <= 0:
                h.pop()
            h.append(c)
        return h[:-1]
    return half(pts) + half(pts[::-1])


def wind_area(shape: tuple[Pt, ...], to_deg: float, km: float, half: int = 45) -> list[Pt]:
    """Ekrandaki boyalı dilimle aynı: şeklin her köşesinden ±45°, `km` uzunlukta (web/src/pilot/geo.ts windArea)."""
    out = list(shape)
    for x, y in _hull(list(shape)):
        for a in range(-half, half + 1, 3):
            t = math.radians(to_deg + a)
            out.append((x + math.sin(t) * km / (KM * math.cos(math.radians(y))), y + math.cos(t) * km / KM))
    return _hull(out)


def _from_fire(shape: tuple[Pt, ...], p: Pt) -> float:
    if len(shape) < 3:
        return _km(shape[0], p)
    return 0.0 if _inside(list(shape), p) else min(_dist(p, a, b) for a, b in zip(shape, [*shape[1:], shape[0]], strict=True))


def _danger(shape: tuple[Pt, ...], to_deg: float | None):
    """Nokta tehlikeli alanda mı; kutuların dışındaki noktalar ayrıntılı hesaba girmez."""
    area = wind_area(shape, to_deg, WIND_KM) if to_deg is not None else None
    grow = AROUND_KM / (KM * 0.78)                  # derece; 0,78 < cos(37,7°)
    x0, y0, x1, y1 = roads._box(list(shape))
    ax0, ay0, ax1, ay1 = roads._box(area) if area else (0, 0, 0, 0)

    def bad(p: Pt) -> bool:
        if area and ax0 <= p[0] <= ax1 and ay0 <= p[1] <= ay1 and _inside(area, p):
            return True
        return x0 - grow <= p[0] <= x1 + grow and y0 - grow <= p[1] <= y1 + grow and _from_fire(shape, p) <= AROUND_KM
    return bad


def _share(line: list[Pt], bad) -> float:
    """Çizginin tehlikeli alanda kalan payı (100 m'de bir yoklanır)."""
    hit = n = 0
    for a, b in pairwise(line):
        k = max(1, math.ceil(_km(a, b) / 0.1))
        n += k
        hit += sum(bad((a[0] + (b[0] - a[0]) * (j + 0.5) / k, a[1] + (b[1] - a[1]) * (j + 0.5) / k)) for j in range(k))
    return hit / n if n else 0.0


@lru_cache(1)
def _main() -> int:
    return roads.network()["out"]


@lru_cache(32)
def _open_net(closed: tuple[Pt, ...], ring: tuple[Pt, ...] | None) -> tuple[frozenset[int], frozenset[int]]:
    """Kapalı kenarlar ve ana ağa hâlâ bağlı kavşaklar."""
    gone, adj = roads.blocked(roads.network()["edges"], list(closed), list(ring) if ring else None), _graph()[0]
    seen, todo = {_main()}, [_main()]
    while todo:
        for w, i in adj[todo.pop()]:
            if w not in seen and i not in gone:
                seen.add(w)
                todo.append(w)
    return gone, frozenset(seen)


def warm_up() -> None:
    """Sunucu açılırken çalışır: ilk olay açıldığında yol ağı hazır olsun."""
    _graph()
    roads.access()


@lru_cache(32)
def supply(shape: tuple[Pt, ...], closed: tuple[Pt, ...], ring: tuple[Pt, ...] | None, own: tuple[tuple, ...] = ()) -> dict:
    """Araçla yangına yaklaşılabilen en yakın nokta; oraya açık yoldan en yakın su noktaları ve itfaiyeler."""
    edges, (gone, main) = roads.network()["edges"], _open_net(closed, ring)
    open_ = lambda i: i not in gone and edges[i][0] in main
    corners = [*shape, *(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in pairwise(shape))]
    hits = [(s, p) for p in corners if (s := _snap(p, open_, SOURCE_KM))]
    if not hits:
        return {"approach": None, "water": [], "stations": []}
    (_, i, o), _ = min(hits)
    at = _cut(i, o, o)[0]
    go = _Search(gone, [(i, o)], limit=LIMIT)

    def reach(p: Pt, far: float) -> dict | None:
        s = _snap(p, go.ok, far) if _km(p, at) <= SOURCE_KM else None
        return s and {**go.route(s[1], s[2]), "at": list(p), "off_m": round(s[0] * 1000)}

    def closest(rows: list[tuple[Pt, dict]], far: float) -> list[dict]:
        """Açık yoldan en yakın üç; kuş uçuşu uzaklığı üçüncünün yolundan uzun olanlara bakılmaz."""
        best: list[dict] = []
        for p, info in sorted(rows, key=lambda r: _km(r[0], at)):
            if len(best) == 3 and _km(p, at) > best[2]["km"] + far:
                break
            if r := reach(p, far):
                best = sorted([*best, {**info, **r}], key=lambda b: b["km"])[:3]
        return best
    groups = defaultdict(list)                      # her türden üç; elle eklenenler ayrı sayılır
    for k, n, x, y, m2 in data()["water"]:
        groups[k, False].append(((x, y), {"kind": k, "name": n, "m2": m2, "manual": False}))
    for k, n, x, y in own:
        groups[k, True].append(((x, y), {"kind": k, "name": n, "m2": None, "manual": True}))
    water = sorted((w for g in groups.values() for w in closest(g, REACH_KM)), key=lambda w: w["km"])
    stations = closest([((x, y), {"name": n, "approx": bool(a)}) for n, x, y, a in data()["stations"]], 1.0)
    return {"approach": {"at": [round(at[0], 5), round(at[1], 5)], "km": round(_from_fire(shape, at), 1), "road": roads.network()["names"][edges[i][3]] or None},
            "water": water, "stations": stations}


@lru_cache(32)
def ways_out(shape: tuple[Pt, ...], closed: tuple[Pt, ...], ring: tuple[Pt, ...] | None, to_deg: float | None) -> list[dict]:
    """Tehlikeli alandaki yerleşimlerden, bu alandan en az geçerek en yakın büyük yerleşime çıkan yol."""
    d, (gone, main) = roads.network(), _open_net(closed, ring)
    bad = _danger(shape, to_deg)
    places = sorted((_from_fire(shape, (x, y)), n, (x, y)) for n, x, y, _ in d["places"] if _km((x, y), shape[0]) < 40 and bad((x, y)))[:8]
    if not places:
        return []
    open_ = lambda i: i not in gone and d["edges"][i][0] in main
    ahead = wind_area(shape, to_deg, AHEAD_KM, AHEAD_DEG) if to_deg is not None else []
    towns = [(n, s) for n, x, y, _ in data()["towns"] if _from_fire(shape, (x, y)) >= AWAY_KM and not (ahead and _inside(ahead, (x, y))) and _km((x, y), shape[0]) < 60 and (s := _snap((x, y), open_, 1.0))]
    reach = WIND_KM + AROUND_KM + 1 + max(_km(p, shape[0]) for p in shape)
    heavy = {}
    grid = _graph()[2]
    cx, cy, r = int(shape[0][0] / CELL), int(shape[0][1] / CELL), int(reach / (CELL * KM * 0.78)) + 1
    for i in {i for x in range(cx - r, cx + r + 1) for y in range(cy - r, cy + r + 1) for i in grid.get((x, y), ())}:
        if share := _share(d["edges"][i][4], bad):
            heavy[i] = 1 + share * (DANGER - 1)
    doors = [_snap(at, open_, 0.6) for _, _, at in places]
    go = _Search(gone, [(s[1], s[2]) for _, s in towns], heavy, {v for s in doors if s for v in d["edges"][s[1]][:2]}) if towns else None
    out = []
    for (_, name, at), s in zip(places, doors, strict=True):
        r = go.route(s[1], s[2]) if go and s else None
        out.append({"name": name, "at": list(at), "to": towns[r["start"]][0] if r else None, "km": r and r["km"], "roads": r["roads"][::-1] if r else [],
                    "danger_km": r and round(r["km"] * _share([tuple(p) for p in r["line"]], bad), 1), "line": r["line"][::-1] if r else []})
    return out


class NewWater(_In):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    kind: Literal["hydrant", "lake", "pool", "tank"]
    lon: Annotated[float, Field(ge=BBOX[0], le=BBOX[2])]
    lat: Annotated[float, Field(ge=BBOX[1], le=BBOX[3])]


def _own(con) -> list[dict]:
    con.execute(SCHEMA)
    return [dict(r) for r in con.execute("SELECT id, name, kind, lon, lat FROM water_point WHERE removed_at IS NULL ORDER BY id")]


@router.get("/water")
def list_water() -> list[dict]:
    with _db() as con:
        return _own(con)


@router.post("/water", status_code=201)
def add_water(body: NewWater) -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        con.execute("BEGIN IMMEDIATE")
        if len(_own(con)) >= MAX_POINTS:
            raise HTTPException(409, "too many water points")
        con.execute("INSERT INTO water_point(name, kind, lon, lat, created_at) VALUES (?,?,?,?,?)", (body.name, body.kind, body.lon, body.lat, _now()))
        return _own(con)


@router.delete("/water/{wid}")
def remove_water(wid: int) -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        if not con.execute("UPDATE water_point SET removed_at = ? WHERE id = ? AND removed_at IS NULL", (_now(), wid)).rowcount:
            raise HTTPException(404, "unknown water point")
        return _own(con)


@router.get("/incidents/{iid}/supply")
def incident_supply(iid: int) -> dict:
    """Olay için su, itfaiye ve çıkış yolları; kapalı yollar ve çizilen sınır hesaba katılır."""
    i = incidents.get_incident(iid)
    ring = tuple(map(tuple, i["ring"])) if i["ring"] else None
    shape, closed, wind = ring or ((i["lon"], i["lat"]),), tuple(sorted(tuple(r["at"]) for r in i["roads"])), i["wind"]
    own = tuple((w["kind"], w["name"], w["lon"], w["lat"]) for w in list_water())
    to = (wind["from_deg"] + 180) % 360 if wind and wind["kmh"] >= CALM_KMH else None
    return {"osm_date": data()["osm_date"], **supply(shape, closed, ring, own), "ways": ways_out(shape, closed, ring, to)}
