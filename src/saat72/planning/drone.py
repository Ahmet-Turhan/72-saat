"""İHA uçuş (sorti) planı: batarya kısıtlı, çok kalkış noktalı rota (OR-Tools) ve ızgara tarama referansı.

Bir sorti = kalkış noktasından çıkıp hücreleri dolaşıp aynı noktaya dönen, süresi kullanılabilir
batarya süresini aşmayan uçuş. Batarya değişimi sortiler arasında yapılır (simülasyonda).
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass, field

import numpy as np
from ortools.constraint_solver import pywrapcp, routing_enums_pb2


@dataclass
class Sortie:
    launch: int                     # kalkış noktası indeksi
    cells: list[int]                # hücre indeksleri (ziyaret sırası)
    tasks: list[str]                # her hücre için görev tipi
    service_s: list[float]
    duration_s: float               # planlanan toplam süre (dönüş dahil)
    value: float = 0.0
    batch: int = 0
    meta: dict = field(default_factory=dict)


def sortie_duration(launch_xy, cells_xy, service_s, speed: float) -> float:
    """Kalkış → hücreler → kalkış: uçuş + görev süresi (s)."""
    pts = np.vstack([launch_xy, *cells_xy, launch_xy]) if len(cells_xy) else np.array([launch_xy])
    legs = np.linalg.norm(np.diff(pts, axis=0), axis=1).sum() if len(pts) > 1 else 0.0
    return float(legs / speed + sum(service_s))


def plan_sorties(xy: np.ndarray, value: np.ndarray, service_s: np.ndarray, tasks: list[str], cell_idx: np.ndarray,
                 launches: np.ndarray, drones_per_launch: list[int], speed: float, usable_s: float,
                 time_limit_s: float = 180, batch: int = 0,
                 solution_limit: int | None = 300) -> tuple[list[Sortie], np.ndarray, float]:
    """Bir hücre grubu için sortiler. Dönüş: (sortiler, düşürülen düğümler, çözüm süresi s).

    Ödül toplayan araç rotalama: her düğüm düşürülebilir, ceza = değer. Araç = sorti; kapasite = batarya süresi.
    """
    t0 = time.perf_counter()
    n_l, n = len(launches), len(xy)
    pts = np.vstack([launches, xy])
    rt = np.linalg.norm(xy[:, None] - launches[None], axis=2).min(1) * 2 / speed + service_s
    reach = np.flatnonzero(rt <= usable_s)
    if reach.size == 0:
        return [], np.arange(n), time.perf_counter() - t0
    # sorti sayısı tahmini: toplam iş / (kullanılabilir süre − ortalama gidiş-dönüş)
    hop = 260 / speed
    work = float((service_s[reach] + hop).sum())
    trip = float(np.median(rt[reach] - service_s[reach]))
    n_v = max(1, math.ceil(work / max(usable_s - trip, usable_s * 0.3) * 1.3) + n_l)
    share = np.asarray(drones_per_launch, float) / sum(drones_per_launch)
    v_launch = np.repeat(np.arange(n_l), np.maximum(1, np.round(share * n_v).astype(int)))
    starts = v_launch.tolist()

    dist_s = np.linalg.norm(pts[:, None] - pts[None], axis=2) / speed
    serv = np.concatenate([np.zeros(n_l), service_s])
    transit = np.round(dist_s + serv[:, None]).astype(np.int64)  # i'den çıkarken i'deki görev süresi eklenir

    man = pywrapcp.RoutingIndexManager(len(pts), len(starts), starts, starts)
    rm = pywrapcp.RoutingModel(man)
    cb = rm.RegisterTransitCallback(lambda i, j: int(transit[man.IndexToNode(i), man.IndexToNode(j)]))
    rm.SetArcCostEvaluatorOfAllVehicles(cb)
    rm.AddDimension(cb, 0, int(usable_s), True, "time")
    reachable = np.zeros(n, bool)
    reachable[reach] = True
    for k in range(n):
        # ulaşılamayan hücre cezasız düşürülür
        pen = int(1000 + 1e5 * value[k]) if reachable[k] else 0
        rm.AddDisjunction([man.NodeToIndex(n_l + k)], pen)
    p = pywrapcp.DefaultRoutingSearchParameters()
    p.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    p.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    p.time_limit.FromMilliseconds(int(time_limit_s * 1000))  # güvenlik sınırı; dolarsa sonuç tekrar üretilemez
    if solution_limit:  # çözüm sayısı sınırı: aynı girdi → aynı plan (süre sınırı makine hızına bağlı)
        p.solution_limit = solution_limit
    sol = rm.SolveWithParameters(p)

    out, visited = [], set()
    if sol is not None:
        for v in range(len(starts)):
            i, seq = rm.Start(v), []
            while not rm.IsEnd(i):
                node = man.IndexToNode(i)
                if node >= n_l:
                    seq.append(node - n_l)
                i = sol.Value(rm.NextVar(i))
            if not seq:
                continue
            visited.update(seq)
            out.append(make_sortie(starts[v], seq, xy, value, service_s, tasks, cell_idx, launches, speed, batch))
    dropped = np.array(sorted(set(range(n)) - visited), dtype=int)
    return out, dropped, time.perf_counter() - t0


def make_sortie(launch, seq, xy, value, service_s, tasks, cell_idx, launches, speed, batch=0) -> Sortie:
    seq = list(seq)
    return Sortie(launch=int(launch), cells=[int(cell_idx[k]) for k in seq], tasks=[tasks[k] for k in seq],
                  service_s=[float(service_s[k]) for k in seq],
                  duration_s=sortie_duration(launches[launch], xy[seq], service_s[seq], speed),
                  value=float(value[seq].sum()), batch=batch)


def order_sorties(sorties: list[Sortie]) -> list[Sortie]:
    """Grup sırası korunur; grup içinde değer/süre oranı yüksek sorti önce uçar."""
    return sorted(sorties, key=lambda s: (s.batch, -s.value / max(s.duration_s, 1)))


def lawnmower_order(ix: np.ndarray, iy: np.ndarray) -> np.ndarray:
    """Izgara tarama sırası: satır satır, her satırda yön değiştirerek (boustrophedon)."""
    rows = iy - iy.min()
    key = np.where(rows % 2 == 0, ix, -ix)
    return np.lexsort((key, rows))


def pack_sorties(order: np.ndarray, xy: np.ndarray, value: np.ndarray, service_s: np.ndarray, tasks: list[str],
                 cell_idx: np.ndarray, launches: np.ndarray, launch: int, speed: float, usable_s: float) -> list[Sortie]:
    """Verilen sırayı bozmadan, batarya izin verdiği kadar hücreyi bir sortiye doldurur (referans yöntem)."""
    out, cur = [], []
    for k in order:
        trial = [*cur, k]
        if sortie_duration(launches[launch], xy[trial], service_s[trial], speed) <= usable_s:
            cur = trial
            continue
        if cur:
            out.append(make_sortie(launch, cur, xy, value, service_s, tasks, cell_idx, launches, speed))
        single = sortie_duration(launches[launch], xy[[k]], service_s[[k]], speed) <= usable_s
        cur = [k] if single else []
    if cur:
        out.append(make_sortie(launch, cur, xy, value, service_s, tasks, cell_idx, launches, speed))
    return out
