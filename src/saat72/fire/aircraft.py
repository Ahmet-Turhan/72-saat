"""Söndürme hava araçlarının hedef hücrelere dağıtımı: su alma noktasına uzaklığa göre tur süresi.

Bir hava aracı bir hedefte sürekli çalışır: hedef → en yakın uygun su kaynağı → hedef. Saatlik su miktarı
kapasite / tur süresi. Hedeflere dağıtım açgözlü (greedy) marjinal kazançla yapılır; kazanç fonksiyonu
değer × (1 − exp(−L / L0)) içbükey olduğu için tek tek eklemede açgözlü seçim iyi çalışır.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.spatial import cKDTree


@dataclass(frozen=True)
class AircraftType:
    name: str
    capacity_l: float
    cruise_speed_mps: float
    refill_min: float
    drop_min: float
    water: str


def aircraft_types(cfg: dict) -> dict[str, AircraftType]:
    return {k: AircraftType(name=k, **v) for k, v in cfg["aircraft_types"].items()}


def cycle_s(a: AircraftType, water_dist_m: np.ndarray) -> np.ndarray:
    """Hedef → su → hedef turunun süresi (s)."""
    return 2 * water_dist_m / a.cruise_speed_mps + (a.refill_min + a.drop_min) * 60


def litres_per_hour(a: AircraftType, water_dist_m: np.ndarray) -> np.ndarray:
    return a.capacity_l * 3600 / cycle_s(a, water_dist_m)


def water_distance(targets_xy: np.ndarray, water_xy: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """En yakın su alma noktasına uzaklık (m) ve o noktanın indisi (yoksa inf, -1)."""
    if len(water_xy) == 0:
        return np.full(len(targets_xy), np.inf), np.full(len(targets_xy), -1)
    d, i = cKDTree(water_xy).query(targets_xy)
    return d, i


def allocate(value: np.ndarray, lph: np.ndarray, saturation: float) -> tuple[np.ndarray, np.ndarray]:
    """value: hedef değerleri (n); lph: araç × hedef saatlik su (m × n).

    Döner: her aracın hedef indisi (m; değeri olmayan hedef kalmadıysa -1) ve hedef başına toplam L/h.
    """
    m, n = lph.shape
    load = np.zeros(n)
    choice = np.full(m, -1)
    free = list(range(m))
    gain = lambda L: 1 - np.exp(-L / saturation)
    while free:
        best = (0.0, -1, -1)
        for i in free:
            g = value * (gain(load + lph[i]) - gain(load))
            j = int(np.argmax(g))
            if g[j] > best[0]:
                best = (float(g[j]), i, j)
        if best[1] < 0:
            break
        _, i, j = best
        choice[i] = j
        load[j] += lph[i, j]
        free.remove(i)
    return choice, load
