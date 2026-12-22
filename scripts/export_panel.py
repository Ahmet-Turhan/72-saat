"""Karar paneli için sıkıştırılmış veri paketi (GPU ve ağ gerektirmez; demo paketi de budur).

Çıktı: data/panel/areas.json ve data/panel/<bölge>/{cells,buildings,timeline,simulation}.json
Koordinatlar bölge başlangıç noktasına göre 1e-6 derece tamsayı olarak yazılır (dosya küçük kalsın).
Kullanım: uv run python -I scripts/export_panel.py
"""

from __future__ import annotations

import json
import sys
import tomllib
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from saat72.regions import areas

OUT = ROOT / "data/panel"
CLASSES = ["no-damage", "minor-damage", "major-damage", "destroyed"]
CELL_FIELDS = ["priority", "priority_pre", "uncertainty", "drone_value", "c_damage", "c_population", "c_access",
               "cpre_shaking", "cpre_population", "cpre_buildings", "cpre_access", "u_model", "u_no_image",
               "u_alignment", "exp_damaged", "n_buildings", "population", "road_m", "mmi_max", "rank", "rank_pre"]
SIM_METRICS = ["verify_wmean_h", "verified_share_6h", "verified_share_12h", "verified_share_24h",
               "team_wmean_h", "team_share_24h", "team_share_72h"]


def q(v, nd=4):
    """JSON için yuvarlama; NaN → None."""
    return None if v is None or (isinstance(v, float) and not np.isfinite(v)) else round(float(v), nd)


def enc(coords: np.ndarray, origin: np.ndarray) -> list[int]:
    """[lon, lat] dizisi → başlangıca göre 1e-6 derece tamsayılar (düz liste)."""
    return np.round((coords - origin) * 1e6).astype(int).ravel().tolist()


def export_area(name: str, area, res_cfg: dict, summ: dict, timing: dict, runs: pd.DataFrame) -> dict:
    d = OUT / name
    d.mkdir(parents=True, exist_ok=True)
    poly = area.polygon(4326)
    origin = np.round(np.array(poly.centroid.coords[0]), 4)

    # hücreler: planlamadaki sırayla (zaman çizelgesindeki indeksler buna göre)
    tl = json.loads((ROOT / f"data/processed/plan/{name}_timeline.json").read_text(encoding="utf-8"))
    cells = gpd.read_file(ROOT / f"data/processed/priority/{name}_cells.geojson").set_index("cell_id")
    cells = cells.loc[tl["cells"]]
    plan = gpd.read_file(ROOT / f"data/processed/plan/{name}_cells.geojson").set_index("cell_id").loc[tl["cells"]]
    rows = []
    for cid, r in cells.iterrows():
        ring = np.asarray(r.geometry.exterior.coords)[:-1]
        c = r.geometry.centroid
        rows.append({"id": cid, "ring": enc(ring, origin), "c": enc(np.array([[c.x, c.y]]), origin),
                     "driver": r.top_driver or "", **{k: q(r[k]) for k in CELL_FIELDS},
                     "opt_drone_h": q(plan.loc[cid, "opt_drone_h"], 3), "opt_team_h": q(plan.loc[cid, "opt_team_h"], 3),
                     "base_drone_h": q(plan.loc[cid, "base_drone_h"], 3), "base_team_h": q(plan.loc[cid, "base_team_h"], 3)})
    (d / "cells.json").write_text(json.dumps({"origin": origin.tolist(), "cells": rows}, separators=(",", ":")),
                                  encoding="utf-8")

    # binalar: sadeleştirilmiş ayak izi + sınıf olasılıkları
    b = gpd.read_file(ROOT / f"data/processed/damage/{name}_microsoft.geojson")
    b["geometry"] = b.to_crs(area.crs).geometry.simplify(0.4).to_crs(4326)
    pcls = b[["p_no", "p_minor", "p_major", "p_destroyed"]].to_numpy()
    imaged = ((b.valid_pre >= 0.9) & (b.valid_post >= 0.9)).to_numpy()
    out = {"origin": origin.tolist(), "classes": CLASSES, "rings": [], "cls": [], "p": [], "conf": [], "flag": []}
    for i, g in enumerate(b.geometry):
        if g is None or g.is_empty:
            continue
        g = max(g.geoms, key=lambda x: x.area) if g.geom_type == "MultiPolygon" else g
        out["rings"].append(enc(np.asarray(g.exterior.coords)[:-1], origin))
        out["cls"].append(int(np.argmax(pcls[i])) if imaged[i] else -1)
        out["p"].append(round(100 * b.p_damaged.iat[i]) if imaged[i] else -1)
        out["conf"].append(round(100 * b.confidence.iat[i]) if imaged[i] else -1)
        # bit 0: hasarlı kararı (eşik), bit 1: hizalama güvenilmez
        out["flag"].append(int(bool(b.damaged.iat[i]) and imaged[i]) | (0 if bool(b.shift_reliable.iat[i]) else 2))
    (d / "buildings.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")

    # zaman çizelgesi: kalkış noktaları da aynı kodlamayla
    tl["launches"] = [enc(np.array([p]), origin) for p in tl["launches"]]
    tl["origin"] = origin.tolist()
    (d / "timeline.json").write_text(json.dumps(tl, separators=(",", ":")), encoding="utf-8")

    # simülasyon dağılımları
    r = runs[runs.region == name]
    sim = {m: {k: [q(v, 3) for v in r[r.method == m][k]] for k in SIM_METRICS} for m in ("optimized", "baseline")}
    (d / "simulation.json").write_text(json.dumps(sim, separators=(",", ":")), encoding="utf-8")

    fleet = res_cfg["fleet"][name]
    x0, y0, x1, y1 = poly.bounds
    return {
        "name": name, "role": area.role, "hazard": area.event.hazard, "event": area.event.name,
        "origin_utc": area.event.origin_utc, "bbox": [q(x0, 5), q(y0, 5), q(x1, 5), q(y1, 5)],
        "damage_layer_h": tl["damage_layer_h"], "damage_layer_utc": summ["damage_layer_available_utc"],
        "horizon_h": tl["horizon_h"], "drones_from_h": tl["drones_from_h"], "teams_from_h": tl["teams_from_h"],
        "drones": fleet["drones"], "teams": fleet["teams"], "launch_points": len(tl["launches"]),
        "endurance_min": res_cfg["vehicle_types"]["recon_drone"]["endurance_min"],
        "usable_share": res_cfg["vehicle_types"]["recon_drone"]["usable_share"],
        "cells": len(rows), "buildings": len(out["cls"]), "buildings_total": summ["buildings"],
        "population": summ["population"], "exp_damaged": summ["exp_damaged"],
        "damaged_roads_removed": summ["damaged_roads_removed"], "uncertainty_mean": summ["uncertainty_mean"],
        "plan_seconds": timing.get("total_s"),
    }


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    res_cfg = tomllib.loads((ROOT / "configs/resources.toml").read_text(encoding="utf-8"))
    summary = json.loads((ROOT / "reports/priority_summary.json").read_text(encoding="utf-8"))
    timing = json.loads((ROOT / "reports/planning_timing.json").read_text(encoding="utf-8"))
    runs = pd.read_csv(ROOT / "reports/simulation_runs.csv")
    OUT.mkdir(parents=True, exist_ok=True)
    meta = []
    for name, area in areas().items():
        meta.append(export_area(name, area, res_cfg, summary[name], timing.get(name, {}), runs))
        sizes = {f.name: round(f.stat().st_size / 1e6, 2) for f in (OUT / name).glob("*.json")}
        print(name, sizes, flush=True)
    (OUT / "areas.json").write_text(json.dumps(meta, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
