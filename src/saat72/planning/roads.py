"""Yol ağı üzerinden seyahat süresi matrisi (kara ekipleri için)."""

from __future__ import annotations

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree


def edge_speed_mps(highway: np.ndarray, speeds: dict) -> np.ndarray:
    kmh = np.array([speeds.get(str(h).replace("_link", ""), speeds["default"]) for h in highway], float)
    return kmh * speeds.get("debris_factor", 1.0) / 3.6


def build_graph(seg_xy_start: np.ndarray, seg_xy_end: np.ndarray, length_m: np.ndarray, speed_mps: np.ndarray):
    """Yönsüz grafik: düğüm = parça uç noktası (0.1 m'ye yuvarlanmış). Dönüş: (seyrek matris, düğüm koordinatları)."""
    ends = np.round(np.vstack([seg_xy_start, seg_xy_end]), 1)
    nodes, inv = np.unique(ends, axis=0, return_inverse=True)
    inv = inv.ravel()
    m = len(seg_xy_start)
    u, v = inv[:m], inv[m:]
    w = np.maximum(length_m / speed_mps, 0.01)
    g = coo_matrix((np.concatenate([w, w]), (np.concatenate([u, v]), np.concatenate([v, u]))),
                   shape=(len(nodes), len(nodes))).tocsr()
    return g, nodes


def travel_matrix(graph, nodes: np.ndarray, places_xy: np.ndarray, targets: int, walk_mps: float,
                  chunk: int = 200) -> np.ndarray:
    """travel[i, j] = i yerinden j hedef hücresine süre (s): yürüme + yol + yürüme.

    places_xy: ilk `targets` satır hücre merkezleri, kalanlar başka yerler (ör. toplanma noktaları).
    """
    d, near = cKDTree(nodes).query(places_xy)
    walk = d / walk_mps
    out = np.empty((len(places_xy), targets), np.float32)
    tnodes = near[:targets]
    for a in range(0, len(places_xy), chunk):
        src = near[a:a + chunk]
        dist = dijkstra(graph, directed=False, indices=src)[:, tnodes]
        out[a:a + chunk] = walk[a:a + chunk, None] + dist + walk[None, :targets]
    out[~np.isfinite(out)] = np.nan
    return out
