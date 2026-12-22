"""Yangın hücre önceliği: maruziyet (nüfus, bina) × tehdit (aktif cepheye yakınlık)."""

from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.spatial import cKDTree

from saat72.priority.scoring import normalize, weighted_geomean


def threat(cell_xy: np.ndarray, front_xy: np.ndarray, scale_m: float) -> tuple[np.ndarray, np.ndarray]:
    """En yakın aktif sıcak noktaya uzaklık (m) ve tehdit = exp(-d/scale); cephe yoksa 0."""
    if len(front_xy) == 0:
        return np.full(len(cell_xy), np.inf), np.zeros(len(cell_xy))
    d, _ = cKDTree(front_xy).query(cell_xy)
    return d, np.exp(-d / scale_m)


def snapshot(cells: pd.DataFrame, hot_xy: np.ndarray, hot_h: np.ndarray, t: float, cfg: dict) -> pd.DataFrame:
    """t saatindeki öncelik: yalnız t'ye kadar görülen sıcak noktalar kullanılır (geleceği görmez).

    cells: x, y (hücre merkezi), population, buildings, first_h (ilk tespit saati, NaN = yok), access (isteğe bağlı).
    """
    seen = hot_h <= t
    front = seen & (hot_h > t - cfg["timeline"]["front_window_h"])
    dist, thr = threat(cells[["x", "y"]].to_numpy(), hot_xy[front], cfg["threat"]["scale_m"])
    burnt = np.isfinite(cells["first_h"].to_numpy()) & (cells["first_h"].to_numpy() <= t)
    thr = np.where(burnt, 0.0, thr)
    pop, bld = normalize(cells["population"].to_numpy()), normalize(cells["buildings"].to_numpy())
    we = cfg["exposure"]
    expo = (we["population"] * pop + we["buildings"] * bld) / (we["population"] + we["buildings"])
    comp = {"exposure": expo, "threat": thr}
    if "access" in cells:  # isteğe bağlı: yol erişimi (ekiplerin ulaşabildiği maruz hücreler öne)
        comp["access"] = cells["access"].to_numpy()
    score = np.where(burnt, 0.0, weighted_geomean(comp, cfg["weights"]))
    last_obs = hot_h[seen].max() if seen.any() else -np.inf
    stale = float(np.clip((t - last_obs) / cfg["uncertainty"]["stale_h"], 0, 1)) if np.isfinite(last_obs) else 1.0
    return pd.DataFrame({"t": t, "front_dist_m": dist, "threat": thr, "burnt": burnt,
                         "priority": score, "uncertainty": stale, "c_population": pop, "c_buildings": bld}
                        | {f"c_{k}": v for k, v in comp.items()},
                        index=cells.index)


def auc(score: np.ndarray, label: np.ndarray) -> float:
    """Mann-Whitney AUC (eşit skorlar yarım sayılır); tek sınıf varsa NaN."""
    label = label.astype(bool)
    n1, n0 = label.sum(), (~label).sum()
    if n1 == 0 or n0 == 0:
        return float("nan")
    r = pd.Series(score).rank().to_numpy()
    return float((r[label].sum() - n1 * (n1 + 1) / 2) / (n1 * n0))
