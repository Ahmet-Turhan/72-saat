"""Karar paneli için sıkıştırılmış veri paketi (GPU ve ağ gerektirmez; demo paketi de budur).

Çıktı: data/panel/areas.json ve data/panel/<bölge>/{cells,buildings,timeline,simulation}.json (deprem),
data/panel/<bölge>/fire.json (orman yangını)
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

    # binalar: sadeleştirilmiş ayak izi + sınıf olasılıkları (senaryoda yalnız ayak izi, tahmin yok)
    if area.imagery:
        b = gpd.read_file(ROOT / f"data/processed/damage/{name}_microsoft.geojson")
    else:
        b = gpd.read_file(ROOT / f"data/processed/priority/{name}_buildings.geojson")
        b = b.assign(p_no=np.nan, p_minor=np.nan, p_major=np.nan, p_destroyed=np.nan, valid_pre=0.0, valid_post=0.0,
                     p_damaged=np.nan, confidence=np.nan, damaged=False, shift_reliable=True)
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
        "name": name, "label": area.label, "label_tr": area.label_tr, "role": area.role, "hazard": area.event.hazard,
        "event": area.event.name, "event_tr": area.event.name_tr,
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


FIRE = ROOT / "data/processed/fire"
FIRE_FIELDS = ["population", "n_buildings", "footprint_m2", "road_m", "c_access", "first_h", "effis_frac", "dnbr_frac"]


def export_fire_area(name: str, area, fcfg: dict, reports: dict) -> dict:
    """Yangın bölgesi: hücreler, karar anlarındaki öncelik/tehdit, sıcak noktalar, su noktaları, hava aracı planı."""
    d = OUT / name
    d.mkdir(parents=True, exist_ok=True)
    poly = area.polygon(4326)
    origin = np.round(np.array(poly.centroid.coords[0]), 4)
    cells = gpd.read_file(FIRE / f"{name}_cells.geojson")
    prog = pd.read_csv(FIRE / f"{name}_progression.csv").set_index("cell_id")  # en güncel ilerleyiş + dNBR
    for k in ("first_h", "effis_frac", "dnbr_frac"):
        cells[k] = cells.cell_id.map(prog[k])
    idx = pd.Series(np.arange(len(cells)), index=cells.cell_id)
    rows = []
    for _, r in cells.iterrows():
        c = r.geometry.centroid
        rows.append({"id": r.cell_id, "ring": enc(np.asarray(r.geometry.exterior.coords)[:-1], origin),
                     "c": enc(np.array([[c.x, c.y]]), origin), **{k: q(r[k], 3) for k in FIRE_FIELDS}})
    tl = pd.read_csv(FIRE / f"{name}_timeline.csv.gz")
    times = sorted(tl.t.unique().tolist())
    pri, thr, unc = [], [], []
    for t in times:
        s = tl[tl.t == t].set_index("cell_id").reindex(cells.cell_id)
        pri.append(np.round(1000 * s.priority.fillna(0)).astype(int).tolist())
        thr.append(np.round(1000 * s.threat.fillna(0)).astype(int).tolist())
        unc.append(q(s.uncertainty.iloc[0], 3))

    # gözlenen sıcak noktalar (zaman kaydırıcısıyla birikir)
    sys.path.insert(0, str(ROOT / "scripts"))
    from fire_progression import FIRMS

    from saat72.fire.progression import load_hotspots, scenario_hotspots
    t0 = pd.Timestamp(area.event.origin_utc)
    scenario = area.role == "scenario"
    hot = (scenario_hotspots(FIRE / f"{name}_hotspots.csv", t0, pd.Timestamp(area.event.end_utc)) if scenario
           else load_hotspots(FIRMS, poly, t0 - pd.Timedelta(hours=12), pd.Timestamp(area.event.end_utc)))
    hot_h = ((hot.t - t0).dt.total_seconds() / 3600).round(2)
    water = gpd.read_file(FIRE / f"{name}_water.geojson")
    plans = pd.read_csv(FIRE / f"{name}_aircraft.csv")
    air = {}
    for m, g in plans.groupby("method"):
        air[m] = [[float(r.t), r.aircraft, r.type, int(idx[r.cell_id]), int(r.lph), int(r.water_idx)]
                  for r in g.itertuples()]
    r = area.reference
    if r:
        eff = gpd.read_file(ROOT / f"data/raw/effis/effis_ba_{r['year']}.geojson")
        eff = eff[eff["id"].astype(int) == int(r["id"])].explode(index_parts=False)
    else:  # senaryo: referans sınır yok
        eff = gpd.GeoDataFrame(geometry=[], crs=4326)
    out = {"origin": origin.tolist(), "step_h": fcfg["timeline"]["step_h"], "times": times, "cells": rows,
           "priority": pri, "threat": thr, "uncertainty": unc,
           "hotspots": enc(np.c_[hot.geometry.x, hot.geometry.y], origin), "hotspot_h": hot_h.tolist(),
           "water": enc(np.c_[water.geometry.x, water.geometry.y], origin), "water_kind": water.kind.tolist(),
           "aircraft": air, "perimeter": [enc(np.asarray(g.exterior.coords)[:-1], origin) for g in eff.geometry],
           "daylight_utc": fcfg["aerial"]["daylight_utc"]}
    (d / "fire.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    x0, y0, x1, y1 = poly.bounds
    pr, ac, bl = reports["priority"].get(name, {}), reports["aircraft"].get(name, {}), reports["baseline"].get(name, {})
    return {
        "name": name, "label": area.label, "label_tr": area.label_tr, "role": area.role, "hazard": area.event.hazard,
        "event": area.event.name, "event_tr": area.event.name_tr,
        "origin_utc": area.event.origin_utc, "end_utc": area.event.end_utc,
        "bbox": [q(x0, 5), q(y0, 5), q(x1, 5), q(y1, 5)], "horizon_h": float(times[-1] + fcfg["timeline"]["step_h"]),
        "cells": len(rows), "population": pr.get("population"), "buildings_total": pr.get("buildings"),
        "aircraft": dict(fcfg["aerial_fleet"]),
        "scenario": ({"ignition_lonlat": area.scenario["ignition_lonlat"], "wind_to_deg": area.scenario["wind_to_deg"]}
                     | reports.get("scenario", {}).get(name, {}).get("params", {})) if scenario else None,
        "validation": {"auc_threat": pr.get("mean", {}).get("auc_threat_front"),
                       "auc_baseline": pr.get("mean", {}).get("auc_dist_all_detections"),
                       "useful_share": ac.get("useful_share_mean"), "exposure_share": ac.get("exposure_share_mean"),
                       "dnbr_f1": (bl.get("out_of_region") or {}).get("f1"),
                       "reference_ha": bl.get("reference_ha")} if not scenario else None,
    }


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    res_cfg = tomllib.loads((ROOT / "configs/resources.toml").read_text(encoding="utf-8"))
    summary = json.loads((ROOT / "reports/priority_summary.json").read_text(encoding="utf-8"))
    timing = json.loads((ROOT / "reports/planning_timing.json").read_text(encoding="utf-8"))
    runs = pd.read_csv(ROOT / "reports/simulation_runs.csv")
    OUT.mkdir(parents=True, exist_ok=True)
    meta = []
    for name, area in areas("earthquake").items():
        meta.append(export_area(name, area, res_cfg, summary[name], timing.get(name, {}), runs))
        sizes = {f.name: round(f.stat().st_size / 1e6, 2) for f in (OUT / name).glob("*.json")}
        print(name, sizes, flush=True)
    fcfg = tomllib.loads((ROOT / "configs/fire.toml").read_text(encoding="utf-8"))
    rep = {k: (json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}) for k, f in
           {"priority": ROOT / "reports/fire_priority.json", "aircraft": ROOT / "reports/fire_aircraft.json",
            "baseline": ROOT / "reports/fire_baseline.json",
            "scenario_all": ROOT / "reports/fire_scenario.json"}.items()}
    rep["scenario"] = rep.pop("scenario_all").get("scenarios", {})
    rep["baseline"] = rep["baseline"].get("areas", {})
    for name, area in areas("wildfire").items():
        if not (FIRE / f"{name}_aircraft.csv").exists():
            print(name, "atlandı: yangın planı yok (scripts/fire_aircraft.py)", flush=True)
            continue
        meta.append(export_fire_area(name, area, fcfg, rep))
        print(name, {f.name: round(f.stat().st_size / 1e6, 2) for f in (OUT / name).glob("*.json")}, flush=True)
    (OUT / "areas.json").write_text(json.dumps(meta, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
