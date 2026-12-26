"""Yol erişimi: hangi yerleşimin tek çıkışı var, hangisi kapanan yollar yüzünden yolsuz kaldı.

Yol ağı `yollar.json.gz` dosyasından gelir (scripts/build_roads.py, OpenStreetMap). Hesap yalnız haritadaki bağlantıya bakar;
yolun genişliği, durumu ve geçiş süresi bilinmez. Toprak ve orman yolları ayrı tutulur, çıkış sayılmaz.

Yöntem: ağdaki "köprü" kenarlar (kesilince ağı ikiye ayıranlar) bulunur, geri kalan sağlam parçalar bir ağaç oluşturur.
Yerleşimin çevresindeki kavşakların bu ağaçtaki ortak atası ana ağ değilse, oradan ana ağa giden yol tektir.
"""

from __future__ import annotations

import gzip
import json
import math
from functools import lru_cache
from itertools import pairwise
from pathlib import Path
from threading import Lock
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from saat72.api import incidents

FILE = Path(__file__).with_name("yollar.json.gz")
KM = 111.32
PARALLEL_KM = 0.03                                  # bölünmüş yolun iki yönü birlikte kapanır
SNAP_KM = 0.08                                      # işaretlenen nokta yola en çok bu kadar uzak olabilir

AROUND_KM = 16                                      # olayın çevresinde bildirilen yerleşimler (ekran 15 km gösterir)

Pt = tuple[float, float]
_LOCK = Lock()
router = APIRouter(prefix="/api", tags=["roads"])


def network() -> dict:
    """Yol ağı; aynı anda gelen ilk istekler beklesin, dosya bir kez okunsun."""
    with _LOCK:
        return _network()


@lru_cache(1)
def _network() -> dict:
    """nodes sayısı, edges [a, b, toprak mı, ad no, çizgi, sınıf (0 ana, 1 tali, 2 sokak)], names, places [ad, boylam, enlem, kavşaklar], out (veri alanının dışına çıkan düğüm)."""
    d = json.loads(gzip.decompress(FILE.read_bytes()))
    for e in d["edges"]:                            # çizgi: ilk nokta ve farklar, 1e-5 derece
        x = y = 0
        pts = []
        for i in range(0, len(e[4]), 2):
            x, y = x + e[4][i], y + e[4][i + 1]
            pts.append((x / 1e5, y / 1e5))
        e[4] = pts
        e.append(_box(pts))                         # e[6]: hızlı eleme için sınır kutusu
    d["through"] = _through(d)
    return d


def _through(d: dict) -> list[bool]:
    """Çıkmaz sokaklar bağlantıyı değiştirmez: ucunda yerleşim olmayan kenarlar hesaba girmez (işaretlenen yol yine aranırken durur)."""
    fixed = {v for p in d["places"] for v in p[3]} | {d["out"]}
    at: list[list[int]] = [[] for _ in range(d["nodes"])]
    for i, e in enumerate(d["edges"]):
        at[e[0]].append(i)
        if e[1] != e[0]:
            at[e[1]].append(i)
    use = [e[0] != e[1] for e in d["edges"]]
    left = [sum(use[i] for i in a) for a in at]
    todo = [v for v in range(d["nodes"]) if left[v] == 1 and v not in fixed]
    while todo:
        v = todo.pop()
        for i in at[v]:
            if use[i]:
                use[i] = False
                w = d["edges"][i][0] + d["edges"][i][1] - v
                left[w] -= 1
                if left[w] == 1 and w not in fixed:
                    todo.append(w)
    return use


def _box(pts: list[Pt]) -> tuple[float, float, float, float]:
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def _dist(p: Pt, a: Pt, b: Pt) -> float:
    """Noktanın doğru parçasına uzaklığı (km)."""
    k = KM * math.cos(math.radians(p[1]))
    ax, ay, bx, by = (a[0] - p[0]) * k, (a[1] - p[1]) * KM, (b[0] - p[0]) * k, (b[1] - p[1]) * KM
    dx, dy = bx - ax, by - ay
    n = dx * dx + dy * dy
    t = max(0.0, min(1.0, -(ax * dx + ay * dy) / n)) if n else 0.0
    return math.hypot(ax + t * dx, ay + t * dy)


def _inside(ring: list[Pt], p: Pt) -> bool:
    odd = False
    for (x1, y1), (x2, y2) in zip(ring, [ring[-1], *ring[:-1]], strict=True):
        if (y1 > p[1]) != (y2 > p[1]) and p[0] < (x2 - x1) * (p[1] - y1) / (y2 - y1) + x1:
            odd = not odd
    return odd


def _cross(a: Pt, b: Pt, c: Pt, d: Pt) -> bool:
    s = lambda p, q, r: (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    return s(a, b, c) * s(a, b, d) < 0 and s(c, d, a) * s(c, d, b) < 0


def blocked(edges: list, closed: list[Pt], ring: list[Pt] | None) -> frozenset[int]:
    """Kapatılan noktaların üstündeki ve yangın sınırına değen kenarlar."""
    out: set[int] = set()
    boxes = [e[6] if len(e) > 6 else _box(e[4]) for e in edges]
    for p in closed:
        near = []
        for i, e in enumerate(edges):
            x0, y0, x1, y1 = boxes[i]
            if x0 - 0.002 < p[0] < x1 + 0.002 and y0 - 0.002 < p[1] < y1 + 0.002:
                near.append((min(_dist(p, a, b) for a, b in pairwise(e[4])), i))
        if near and min(near)[0] <= SNAP_KM:
            d, i = min(near)
            out |= {i} | {j for dj, j in near if edges[j][3] == edges[i][3] and edges[i][3] and dj <= d + PARALLEL_KM and not {edges[j][0], edges[j][1]} & {edges[i][0], edges[i][1]}}
    if ring:
        x0, x1, y0, y1 = min(p[0] for p in ring), max(p[0] for p in ring), min(p[1] for p in ring), max(p[1] for p in ring)
        sides = list(zip(ring, [*ring[1:], ring[0]], strict=True))
        for i, e in enumerate(edges):
            g, (bx0, by0, bx1, by1) = e[4], boxes[i]
            if bx1 < x0 or bx0 > x1 or by1 < y0 or by0 > y1:
                continue
            if any(_inside(ring, p) for p in g) or any(_cross(a, b, c, d) for a, b in pairwise(g) for c, d in sides):
                out.add(i)
    return frozenset(out)


def _tree(d: dict, removed: frozenset[int], tracks: bool) -> tuple[list[int], dict[int, tuple[int, int]], int]:
    """Sağlam parça no'ları, ağaçta üst parça ve ona giden köprü kenar, ana ağın parça no'su."""
    n, edges = d["nodes"], d["edges"]
    adj: list[list[tuple[int, int]]] = [[] for _ in range(n)]
    for i, e in enumerate(edges):
        if d["through"][i] and i not in removed and (tracks or not e[2]):
            adj[e[0]].append((e[1], i))
            adj[e[1]].append((e[0], i))
    order, low, bridge = [-1] * n, [0] * n, set()
    t = 0
    for root in range(n):                           # özyinelemesiz Tarjan: ağ binlerce kavşak derinliğinde
        if order[root] >= 0:
            continue
        order[root] = low[root] = t
        t += 1
        stack = [(root, -1, iter(adj[root]))]
        while stack:
            v, via, it = stack[-1]
            for w, i in it:
                if i == via:
                    continue
                if order[w] < 0:
                    order[w] = low[w] = t
                    t += 1
                    stack.append((w, i, iter(adj[w])))
                    break
                low[v] = min(low[v], order[w])
            else:
                stack.pop()
                if stack:
                    u = stack[-1][0]
                    low[u] = min(low[u], low[v])
                    if low[v] > order[u]:
                        bridge.add(via)
    comp, size = [-1] * n, []
    for s in range(n):
        if comp[s] < 0:
            c, todo = len(size), [s]
            comp[s] = c
            size.append(0)
            while todo:
                v = todo.pop()
                size[c] += 1
                for w, i in adj[v]:
                    if comp[w] < 0 and i not in bridge:
                        comp[w] = c
                        todo.append(w)
    core = comp[d["out"]]
    links: dict[int, list[tuple[int, int]]] = {}
    for i in bridge:
        a, b = comp[edges[i][0]], comp[edges[i][1]]
        links.setdefault(a, []).append((b, i))
        links.setdefault(b, []).append((a, i))
    up, todo = {core: (-1, -1)}, [core]
    while todo:
        v = todo.pop()
        for w, i in links.get(v, []):
            if w not in up:
                up[w] = (v, i)
                todo.append(w)
    return comp, up, core


def _chain(comps: set[int], up: dict[int, tuple[int, int]]) -> list[int] | None:
    """Yerleşimden ana ağa giden ve hepsi zorunlu olan köprü kenarlar; birden çok çıkış varsa boş, hiç yol yoksa None."""
    paths = []
    for c in comps:
        if c not in up:
            continue
        p = [c]
        while up[p[-1]][0] >= 0:
            p.append(up[p[-1]][0])
        paths.append(p[::-1])                       # ana ağdan yerleşime
    if not paths:
        return None
    k = 0
    while all(len(p) > k + 1 for p in paths) and len({p[k + 1] for p in paths}) == 1:
        k += 1
    return [up[c][1] for c in paths[0][1:k + 1]]


@lru_cache(32)
def access(closed: tuple[Pt, ...] = (), ring: tuple[Pt, ...] | None = None) -> list[dict]:
    """Her yerleşim için durum: "ok" (en az iki çıkış), "one" (tek çıkış), "cut" (yol kalmadı), "none" (haritada zaten araç yolu yok)."""
    d = network()
    edges, gone = d["edges"], blocked(d["edges"], list(closed), list(ring) if ring else None)
    comp, up, _ = _tree(d, gone, tracks=False)
    comp2, up2, _ = _tree(d, gone, tracks=True)         # toprak yollar da sayılırsa
    base = access() if gone else None
    out = []
    for k, (name, x, y, nodes) in enumerate(d["places"]):
        chain = _chain({comp[v] for v in nodes}, up)
        r = {"name": name, "at": [x, y], "state": "ok" if chain == [] else "one", "track": False, "road": None}
        if chain is None:
            r["state"] = "cut" if base and base[k]["state"] != "none" else "none"
            r["track"] = any(comp2[v] in up2 for v in nodes)
        elif chain:
            r["track"] = _chain({comp2[v] for v in nodes}, up2) == []
            km = [sum(math.hypot((a[0] - b[0]) * KM * math.cos(math.radians(a[1])), (a[1] - b[1]) * KM) for a, b in pairwise(edges[i][4])) for i in chain]
            named: dict[str, float] = {}
            for i, v in zip(chain, km, strict=True):
                if edges[i][3]:
                    named[d["names"][edges[i][3]]] = named.get(d["names"][edges[i][3]], 0) + v
            r["road"] = {"name": max(named, key=named.get) if named else None, "km": round(sum(km), 1), "lines": [edges[i][4] for i in chain]}
        out.append(r)
    return out


@router.get("/roads/single")
def single_exit() -> dict:
    """İl genelinde, hiçbir yol kapalı değilken tek çıkışı olan yerleşimler."""
    return {"osm_date": network()["osm_date"], "places": [r for r in access() if r["state"] == "one"]}


@router.get("/roads/try")
def try_closing(at: Annotated[list[str], Query(min_length=1, max_length=10)]) -> dict:
    """Hazırlık denemesi: bu noktalardaki yollar kapansa kim yolsuz kalır, kimin tek çıkışı kalır. Kayıt yazılmaz."""
    try:
        pts = tuple(sorted({(round(float(x), 5), round(float(y), 5)) for x, y in (a.split(",") for a in at)}))
    except ValueError:
        raise HTTPException(422, "at must be lon,lat") from None
    was = {tuple(r["at"]): r["state"] for r in access()}
    new = [r for r in access(pts) if r["state"] != was[tuple(r["at"])]]
    return {k: [r for r in new if r["state"] == k] for k in ("cut", "one")}


@router.get("/incidents/{iid}/access")
def incident_access(iid: int) -> dict:
    """Olaydaki kapalı yollara ve çizilen sınıra göre çevredeki (depremde ildeki) yerleşimlerin yol durumu."""
    i = incidents.get_incident(iid)
    ring = tuple(map(tuple, i["ring"])) if i["ring"] else None
    pts = list(ring or [(i["lon"], i["lat"])])
    rows = access(tuple(sorted(tuple(r["at"]) for r in i["roads"])), ring)
    return {"osm_date": network()["osm_date"], "places": [r for r in rows if r["state"] != "ok" and (i["hazard"] != "wildfire" or min(_dist(tuple(r["at"]), p, p) for p in pts) <= AROUND_KM)]}
