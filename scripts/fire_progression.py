"""Yangın ilerleyişi: FIRMS sıcak noktalarından 250 m hücre başına yangının ulaştığı saat ve doğrulaması.

Referans: EFFIS son yanık alan sınırı (hücrenin en az yarısı içindeyse yanmış) ve varsa dNBR (>= 0.10,
hücrenin en az yarısı). Sıcak noktalar yalnız uydunun geçtiği anlarda görülür (günde ~4 geçiş), bu yüzden
varış saati gerçek varıştan sonra olabilir; duyarlılık (recall) bu kaybı gösterir.

Çıktı: data/processed/fire/<bölge>_progression.csv, reports/fire_progression.json
Kullanım: python -I scripts/fire_progression.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from rasterio.features import rasterize

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from saat72.fire.metrics import confusion_metrics
from saat72.fire.progression import arrival_hours, burnt_by, load_hotspots
from saat72.grid import make_grid
from saat72.regions import areas

FIRMS = [ROOT / "data/raw/firms/viirs-snpp_2021_Turkey.csv", ROOT / "data/raw/firms/modis_2021_Turkey.csv"]
OUT = ROOT / "data/processed/fire"
CELL = 250.0


def cover_fraction(grid: gpd.GeoDataFrame, geoms: gpd.GeoSeries) -> np.ndarray:
    u = geoms.union_all()
    return (grid.geometry.intersection(u).area / grid.geometry.area).to_numpy()


def dnbr_fraction(grid: gpd.GeoDataFrame, name: str) -> np.ndarray | None:
    f = OUT / f"{name}_dnbr.tif"
    if not f.exists():
        return None
    with rasterio.open(f) as src:
        d = src.read(1)
        ids = rasterize(((g, i + 1) for i, g in enumerate(grid.geometry)), d.shape, transform=src.transform,
                        fill=0, dtype="int32")
    ok = (d != -32768) & (ids > 0)
    burnt = np.bincount(ids[ok], weights=(d[ok] >= 100).astype(float), minlength=len(grid) + 1)[1:]
    n = np.bincount(ids[ok], minlength=len(grid) + 1)[1:]
    with np.errstate(invalid="ignore"):
        return np.where(n > 0, burnt / n, np.nan)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    rep = {}
    for name, area in areas("wildfire").items():
        crs = area.crs
        poly = area.polygon(crs)
        grid = make_grid(poly, CELL, crs)
        t0 = pd.Timestamp(area.event.origin_utc)
        t_end = pd.Timestamp(area.event.end_utc)
        hot = load_hotspots(FIRMS, area.polygon(4326), t0 - pd.Timedelta(hours=12), t_end + pd.Timedelta(hours=12))
        arr = arrival_hours(grid, hot, t0)
        r = area.reference
        eff = gpd.read_file(ROOT / f"data/raw/effis/effis_ba_{r['year']}.geojson")
        eff = eff[eff["id"].astype(int) == int(r["id"])].to_crs(crs)
        arr["effis_frac"] = cover_fraction(grid, eff.geometry)
        dn = dnbr_fraction(grid, name)
        arr["dnbr_frac"] = dn if dn is not None else np.nan
        arr.to_csv(OUT / f"{name}_progression.csv", index=False)

        reached = burnt_by(arr["first_h"].to_numpy(), np.inf)
        res = {"cells": len(grid), "hotspots": len(hot), "overpasses": int(hot.t.dt.floor("h").nunique()),
               "vs_effis": confusion_metrics(reached, arr["effis_frac"].to_numpy() >= 0.5)}
        if dn is not None:
            res["vs_dnbr"] = confusion_metrics(reached, np.nan_to_num(arr["dnbr_frac"].to_numpy()) >= 0.5)
        # yanmış alan eğrisi: her 6 saatte bir yangının ulaştığı hücre alanı (ha)
        hrs = np.arange(0, (t_end - t0).total_seconds() / 3600 + 12, 6)
        res["reached_ha_by_hour"] = {int(h): round(float(burnt_by(arr["first_h"].to_numpy(), h).sum()) * CELL**2 / 1e4)
                                     for h in hrs}
        rep[name] = res
        v = res["vs_effis"]
        print(f"{name}: {len(hot)} tespit, {res['overpasses']} geçiş | EFFIS'e göre hücre P {v['precision']:.2f} "
              f"R {v['recall']:.2f} F1 {v['f1']:.2f}"
              + (f" | dNBR'ye göre F1 {res['vs_dnbr']['f1']:.2f}" if "vs_dnbr" in res else ""), flush=True)
    (ROOT / "reports/fire_progression.json").write_text(json.dumps(rep, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
