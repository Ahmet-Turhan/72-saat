"""Yangın hücre önceliği (250 m) zaman içinde: maruziyet (nüfus, bina) × tehdit (aktif cephe) × erişim.

Her karar anında (t0'dan itibaren step_h saatte bir) yalnız o ana kadar görülen FIRMS sıcak noktaları kullanılır.
Doğrulama: t anındaki tehdidin, sonraki horizon_h saatte yangının ulaştığı hücreleri ayırt etme gücü (AUC) ve
nüfus ağırlıklı yakalama oranı (ilk K hücre). Karşılaştırma: (a) bugüne kadarki tüm tespitlere uzaklık,
(b) yalnız nüfus sıralaması (tehdit yok).

Girdi: data/processed/fire/<bölge>_progression.csv (scripts/fire_progression.py), FIRMS, Meta HRSL nüfus,
Microsoft ayak izleri, OSM yolları. Ayarlar: configs/fire.toml (+ yol ayarları configs/priority.toml).
Çıktı: data/processed/fire/<bölge>_cells.geojson, data/processed/fire/<bölge>_timeline.csv.gz,
reports/fire_priority.json
Kullanım: python -I scripts/build_fire_priority.py [--regions Marmaris ...]
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import tomllib
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import requests

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from build_priority import cell_key, population, road_network
from fire_progression import FIRMS
from footprint_coverage import MS_INDEX, ms_buildings

from saat72.fire.priority import auc, snapshot, threat
from saat72.fire.progression import load_hotspots, scenario_hotspots
from saat72.grid import make_grid
from saat72.priority.scoring import access_score
from saat72.regions import areas

OUT = ROOT / "data/processed/fire"


def pop_recall(rank_score: np.ndarray, pop: np.ndarray, label: np.ndarray, k: int) -> float:
    """İlk k hücrenin, sonraki ufukta yangının ulaştığı nüfusun ne kadarını kapsadığı."""
    tot = pop[label].sum()
    if tot <= 0:
        return float("nan")
    top = np.argsort(-rank_score, kind="stable")[:k]
    return float(pop[top][label[top]].sum() / tot)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--regions", nargs="+", default=list(areas("wildfire")))
    args = ap.parse_args()
    cfg = tomllib.loads((ROOT / "configs/fire.toml").read_text(encoding="utf-8"))
    pcfg = tomllib.loads((ROOT / "configs/priority.toml").read_text(encoding="utf-8"))
    cell = cfg["grid"]["cell_m"]
    index = pd.read_csv(io.StringIO(requests.get(MS_INDEX, timeout=300).text))
    rep_path = ROOT / "reports/fire_priority.json"
    report = json.loads(rep_path.read_text(encoding="utf-8")) if rep_path.exists() else {}

    for name, area in areas("wildfire").items():
        if name not in args.regions:
            continue
        crs = area.crs
        poly = area.polygon(crs)
        grid = make_grid(poly, cell, crs)
        prog = pd.read_csv(OUT / f"{name}_progression.csv").set_index("cell_id")
        g = grid.join(prog, on="cell_id")
        ctr = g.geometry.centroid
        g["x"], g["y"] = ctr.x.round(1), ctr.y.round(1)

        # Maruziyet: nüfus (HRSL) ve bina taban alanı (Microsoft)
        g["population"] = g.cell_id.map(population(grid, crs, cell, area.population_source())).fillna(0.0)
        b = ms_buildings(tuple(gpd.GeoSeries([poly], crs=crs).to_crs(4326).total_bounds), index).to_crs(crs)
        c = b.centroid
        b = b[c.within(poly)]
        c = b.centroid
        b["cell_id"] = cell_key(c.x.to_numpy(), c.y.to_numpy(), cell).to_numpy()
        agg = b.assign(a=b.area).groupby("cell_id").agg(n_buildings=("a", "size"), footprint_m2=("a", "sum"))
        g = g.join(agg, on="cell_id")
        g[["n_buildings", "footprint_m2"]] = g[["n_buildings", "footprint_m2"]].fillna(0)
        g["buildings"] = g["footprint_m2"]

        # Erişim: hücre merkezinden sürülebilir yola uzaklık
        roads, _ = road_network(poly, crs, pcfg, None)
        near = gpd.sjoin_nearest(gpd.GeoDataFrame(geometry=ctr, crs=crs), roads, how="left",
                                 max_distance=5000, distance_col="road_m")
        g["road_m"] = near.groupby(level=0).road_m.min().fillna(5000)
        g["c_access"] = access_score(g.road_m.to_numpy(), cfg["access"]["road_scale_m"])

        # Sıcak noktalar (projeksiyonlu), t0'dan itibaren saat
        t0 = pd.Timestamp(area.event.origin_utc)
        t_end = pd.Timestamp(area.event.end_utc)
        scenario = area.role == "scenario"  # senaryo: gözlemler sentetik yayılmadan, doğrulama yapılmaz
        hot = (scenario_hotspots(OUT / f"{name}_hotspots.csv", t0, t_end) if scenario
               else load_hotspots(FIRMS, area.polygon(4326), t0 - pd.Timedelta(hours=12), t_end)).to_crs(crs)
        hot_xy = np.c_[hot.geometry.x, hot.geometry.y]
        hot_h = ((hot["t"] - t0).dt.total_seconds() / 3600).to_numpy()

        step, hz, k = cfg["timeline"]["step_h"], cfg["threat"]["horizon_h"], cfg["validation"]["top_k"]
        times = np.arange(0, (t_end - t0).total_seconds() / 3600 + 1e-6, step)
        cells = g[["x", "y", "population", "buildings", "first_h"]].assign(access=g["c_access"])
        first = g["first_h"].to_numpy()
        pop = g["population"].to_numpy()
        rows, val = [], []
        for t in times:
            s = snapshot(cells, hot_xy, hot_h, float(t), cfg)
            rows.append(s.assign(cell_id=g.cell_id.to_numpy()))
            # doğrulama: t'de yanmamış hücreler; etiket = (t, t+hz] içinde yangının ulaşması
            alive = ~s.burnt.to_numpy()
            label = np.isfinite(first) & (first > t) & (first <= t + hz)
            if scenario or label[alive].sum() < 5 or not (hot_h <= t).any():
                continue
            d_all, _ = threat(cells[["x", "y"]].to_numpy(), hot_xy[hot_h <= t], 1.0)
            val.append({
                "t_h": float(t), "cells_reached_next": int(label[alive].sum()),
                "pop_reached_next": round(float(pop[alive & label].sum())),
                "auc_threat_front": auc(s.threat.to_numpy()[alive], label[alive]),
                "auc_dist_all_detections": auc(-d_all[alive], label[alive]),
                "pop_recall_priority": pop_recall(s.priority.to_numpy()[alive], pop[alive], label[alive], k),
                "pop_recall_population_only": pop_recall(pop[alive], pop[alive], label[alive], k),
                "pop_recall_threat_only": pop_recall(s.threat.to_numpy()[alive], pop[alive], label[alive], k),
            })
        tl = pd.concat(rows, ignore_index=True)
        keep = ["cell_id", "t", "priority", "threat", "front_dist_m", "burnt", "uncertainty"]
        tl = tl[keep].assign(priority=lambda d: d.priority.round(4), threat=lambda d: d.threat.round(4),
                             front_dist_m=lambda d: d.front_dist_m.replace(np.inf, np.nan).round(0))
        tl.to_csv(OUT / f"{name}_timeline.csv.gz", index=False)
        g.drop(columns=["x", "y", "buildings"]).to_crs(4326).to_file(OUT / f"{name}_cells.geojson", driver="GeoJSON")

        v = pd.DataFrame(val)
        mean = v.drop(columns=["t_h"]).mean(numeric_only=True).round(4).to_dict() if len(v) else {}
        report[name] = {"cells": len(g), "buildings": len(b), "population": round(float(pop.sum())),
                        "hotspots": len(hot), "snapshots": len(times), "validated_snapshots": len(v),
                        "horizon_h": hz, "top_k": k, "mean": mean, "per_snapshot": v.round(4).to_dict("records")}
        print(name, json.dumps({kk: report[name][kk] for kk in ("cells", "buildings", "population", "validated_snapshots")}
                               | {"mean": mean}, ensure_ascii=False), flush=True)
        rep_path.write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8")  # bölge bölge kaydet
    rep_path.write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
