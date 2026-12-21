"""Genel araç ve görev tipleri (config'den). Yeni tip = config'de yeni tablo; planlayıcı süreleri buradan alır."""

from __future__ import annotations

import math
from dataclasses import dataclass


@dataclass(frozen=True)
class VehicleType:
    name: str
    kind: str                      # "air" (düz çizgi) veya "road" (yol ağı)
    tasks: tuple[str, ...]
    cruise_speed_mps: float = 0.0
    endurance_min: float = math.inf
    usable_share: float = 1.0
    swap_min: float = 0.0
    walk_speed_mps: float = 1.0

    @property
    def usable_s(self) -> float:
        """Planlamada bir uçuşa izin verilen süre (yedek pay düşülmüş)."""
        return self.endurance_min * self.usable_share * 60


def vehicle_types(cfg: dict) -> dict[str, VehicleType]:
    out = {}
    for name, v in cfg["vehicle_types"].items():
        v = dict(v)
        out[name] = VehicleType(name=name, kind=v.pop("kind"), tasks=tuple(v.pop("tasks")), **v)
    return out


def task_duration_s(task: str, cfg: dict, cell_m: float = 250.0, exp_damaged: float = 0.0) -> float:
    """Görevin hücrede geçen süresi (saniye)."""
    t = cfg["task_types"][task]
    if task == "scan":
        lanes = math.ceil(cell_m / t["swath_m"])
        path = lanes * cell_m + (lanes - 1) * t["swath_m"]
        return path / t["speed_mps"] + (lanes - 1) * t["turn_min"] * 60
    if task == "verify":
        return t["duration_min"] * 60
    if task == "search":
        return min(t["base_min"] + t["per_damaged_building_min"] * exp_damaged, t["max_min"]) * 60
    raise ValueError(f"unknown task type: {task}")
