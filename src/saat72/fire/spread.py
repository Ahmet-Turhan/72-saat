"""Senaryo yangını için basit yayılma modeli: yakıt maskesi üzerinde eliptik varış süresi (en kısa yol).

Gerçek bir yangın davranış modeli değildir (eğim, nem, gündüz/gece, söndürme yok). Rüzgâr yönünde hızlı,
tersinde yavaş yayılan bir elips varsayılır; tutuşma noktası elipsin odağındadır:
    R(θ) = R_baş · (1 − e) / (1 − e·cos θ),   e = √(1 − 1/LB²)
θ: yayılma yönü ile rüzgârın estiği yön arasındaki açı; LB: elipsin boy/en oranı. R_baş ve LB 2021 Muğla
yangınlarının gözlenen varış saatlerinden ayarlanır (scripts/fire_scenario.py).
"""

from __future__ import annotations

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra

# 16 komşu (satranç atı hamleleri dahil): 8 komşuya göre elips şekli daha az köşeli olur
OFFSETS = [(dr, dc) for dr in range(-2, 3) for dc in range(-2, 3)
           if (dr, dc) != (0, 0) and (abs(dr) < 2 and abs(dc) < 2 or abs(dr) + abs(dc) == 3)]


def eccentricity(lb: float) -> float:
    return float(np.sqrt(max(0.0, 1.0 - 1.0 / lb**2)))


def directional_rate(theta: np.ndarray, r_head: float, lb: float) -> np.ndarray:
    """θ yönündeki yayılma hızı (θ = 0: rüzgâr yönü)."""
    e = eccentricity(lb)
    return r_head * (1 - e) / (1 - e * np.cos(theta))


def arrival_time(fuel: np.ndarray, res_m: float, ignition_rc: list[tuple[int, int]], r_head: float, lb: float,
                 wind_to_deg: float) -> np.ndarray:
    """Varış süresi (saat) ızgarası; yanmayan veya ulaşılamayan hücre = inf.

    fuel: hücre başına yanabilirlik çarpanı (0 = yanmaz, 1 = tam hız); r_head: m/saat;
    wind_to_deg: rüzgârın ESTİĞİ yön (kuzeyden saat yönünde, ör. 45 = kuzeydoğuya doğru).
    """
    h, w = fuel.shape
    idx = np.arange(h * w).reshape(h, w)
    wind = np.deg2rad(wind_to_deg)
    rows, cols, times = [], [], []
    for dr, dc in OFFSETS:
        r0, r1 = max(0, -dr), min(h, h - dr)
        c0, c1 = max(0, -dc), min(w, w - dc)
        a = (slice(r0, r1), slice(c0, c1))
        b = (slice(r0 + dr, r1 + dr), slice(c0 + dc, c1 + dc))
        f = 0.5 * (fuel[a] + fuel[b])  # kenar boyunca ortalama yakıt
        ok = (fuel[a] > 0) & (fuel[b] > 0)
        if abs(dr) + abs(dc) == 3:  # at hamlesi: aradaki iki hücre de yanabilir olmalı (ince yanmaz şerit atlanmaz)
            sr, sc = (int(np.sign(dr)), 0) if abs(dr) == 2 else (0, int(np.sign(dc)))
            for m in ((r0 + sr, c0 + sc), (r0 + dr - sr, c0 + dc - sc)):
                ok &= fuel[m[0]:m[0] + (r1 - r0), m[1]:m[1] + (c1 - c0)] > 0
        dist = res_m * np.hypot(dr, dc)
        bearing = np.arctan2(dc, -dr)  # kuzeyden saat yönünde (satır aşağı = güney)
        rate = directional_rate(np.array(bearing - wind), r_head, lb)
        rows.append(idx[a][ok])
        cols.append(idx[b][ok])
        times.append(dist / (rate * f[ok]))
    g = coo_matrix((np.concatenate(times), (np.concatenate(rows), np.concatenate(cols))), shape=(h * w, h * w)).tocsr()
    src = [idx[r, c] for r, c in ignition_rc if fuel[r, c] > 0]
    if not src:
        raise ValueError("ignition point is not on burnable land")
    t = dijkstra(g, directed=True, indices=src, min_only=True)
    return t.reshape(h, w)
