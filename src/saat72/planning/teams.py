"""Kara ekibi ataması: boşta olan ekipler × aday hücreler (OR-Tools doğrusal atama) ve en yakın hücre referansı."""

from __future__ import annotations

import numpy as np
from ortools.graph.python import linear_sum_assignment


def assign_teams(free: list[int], positions: np.ndarray, cand: np.ndarray, travel: np.ndarray,
                 value: np.ndarray, work_s: np.ndarray, top_k: int = 60) -> dict[int, int]:
    """Her boştaki ekibe bir hücre; hücre en fazla bir ekibe. Hedef: Σ değer / (yol + iş süresi) en büyük.

    positions[t] = ekibin bulunduğu düğümün travel satırı; travel[pos, cell] saniye.
    """
    if not free or cand.size == 0:
        return {}
    rate = value[cand][None] / (travel[positions[free]][:, cand] + work_s[cand][None])
    # her ekip için en iyi top_k aday birleşimi (problem küçük kalsın)
    keep = np.unique(np.argsort(-rate, axis=1)[:, :top_k])
    rate = rate[:, keep]
    if rate.shape[1] < len(free):  # hücre sayısı ekipten azsa: en iyi ekipler alır
        rate = np.hstack([rate, np.full((len(free), len(free) - rate.shape[1]), -1.0)])
    # çözücü kare problem ister: eksik ekip satırları sıfır maliyetli sahte satırlarla doldurulur
    rate = np.nan_to_num(rate, nan=-1.0)
    a = linear_sum_assignment.SimpleLinearSumAssignment()
    scale = 1e6 / max(float(rate.max()), 1e-12)
    for i in range(rate.shape[1]):
        for j in range(rate.shape[1]):
            a.add_arc_with_cost(i, j, int(-rate[i, j] * scale) if i < len(free) else 0)
    if a.solve() != a.OPTIMAL:
        raise RuntimeError("team assignment failed")
    out = {}
    for i, t in enumerate(free):
        j = a.right_mate(i)
        if j < len(keep) and rate[i, j] >= 0:
            out[t] = int(cand[keep[j]])
    return out


def nearest_cell(pos: int, cand: np.ndarray, travel: np.ndarray) -> int:
    """Referans: en kısa yol süresindeki aday hücre."""
    return int(cand[np.argmin(travel[pos, cand])])
