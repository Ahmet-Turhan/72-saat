"""Senaryo yangını: 2021 Muğla yangınlarından yayılma hızı ayarı + senaryo bölgesinde varış saatleri.

1) Ayar: her gerçek yangında tutuşma noktası = ilk FIRMS tespitlerinin merkezi. Eliptik model (spread.py),
   elips oranı LB ve rüzgâr yönü ızgarada aranır; baş hızı R, EFFIS içinde FIRMS varışı olan hücrelerde
   gözlenen varış saatine medyan mutlak hatayı en aza indiren değerdir. Senaryo, dört yangının medyan R ve LB'sini
   kullanır (rüzgâr yönü senaryo ayarıdır).
2) Senaryo: yakıt (ESA WorldCover) üzerinde varış saati → 250 m hücrelerde ilk varış; ufuk sonrası yanmamış sayılır.
   Gözlem: her hücre yangının ulaştığı anda bir "tespit" üretir (senaryoda sahadan tam gözlem varsayımı).

Çıktı: data/processed/fire/<bölge>_progression.csv, <bölge>_hotspots.csv, <bölge>_arrival.tif; reports/fire_scenario.json
Kullanım: python -I scripts/fire_scenario.py [--skip-calibration]
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import tomllib
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject
from rasterio.windows import from_bounds

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from build_priority import cell_key
from fire_progression import FIRMS

from saat72.fire.progression import load_hotspots
from saat72.fire.spread import arrival_time
from saat72.grid import make_grid
from saat72.regions import Area, areas

OUT = ROOT / "data/processed/fire"
REPORT = ROOT / "reports/fire_scenario.json"


def fuel_raster(area: Area, sc: dict, margin_m: float = 0.0) -> tuple[np.ndarray, rasterio.Affine, str]:
    """Bölge kutusunu kaplayan res_m metrelik UTM ızgarasında yanabilirlik çarpanı (WorldCover sınıflarından)."""
    crs, res = area.crs, float(sc["res_m"])
    x0, y0, x1, y1 = area.polygon(crs).buffer(margin_m).bounds
    x0, y0 = math.floor(x0 / res) * res, math.floor(y0 / res) * res
    w, h = math.ceil((x1 - x0) / res), math.ceil((y1 - y0) / res)
    dst_tr = from_origin(x0, y0 + h * res, res, res)
    lo, la, hi_lo, hi_la = gpd.GeoSeries([area.polygon(crs).buffer(margin_m + 500)], crs=crs).to_crs(4326).total_bounds
    out = np.zeros((h, w), np.float32)
    lut = np.zeros(256, np.float32)
    for k, v in sc["fuel"].items():
        lut[int(k)] = v
    # WorldCover 3°×3° karoları; bölge karo sınırını aşmıyorsa tek karo yeterli
    tiles = {(3 * math.floor(a / 3), 3 * math.floor(b / 3)) for a in (la, hi_la) for b in (lo, hi_lo)}
    for lat, lon in tiles:
        url = "/vsicurl/" + sc["worldcover_url"].format(lat=lat, lon=lon)
        with rasterio.open(url) as src:
            win = from_bounds(lo, la, hi_lo, hi_la, src.transform).round_offsets().round_lengths()
            cls = src.read(1, window=win, boundless=True, fill_value=0)
            tmp = np.zeros((h, w), np.float32)
            reproject(lut[cls], tmp, src_transform=src.window_transform(win), src_crs=src.crs, dst_transform=dst_tr,
                      dst_crs=crs, resampling=Resampling.average)
            out = np.maximum(out, tmp)
    return out, dst_tr, crs


def to_rc(tr: rasterio.Affine, x: float, y: float) -> tuple[int, int]:
    c, r = ~tr * (x, y)
    return int(r), int(c)


def snap_burnable(fuel: np.ndarray, rc: tuple[int, int], max_px: int = 20) -> tuple[int, int]:
    """Tutuşma noktası yanmaz piksele düşerse en yakın yanabilir piksel."""
    r, c = rc
    if 0 <= r < fuel.shape[0] and 0 <= c < fuel.shape[1] and fuel[r, c] > 0:
        return r, c
    rr, cc = np.nonzero(fuel[max(r - max_px, 0):r + max_px + 1, max(c - max_px, 0):c + max_px + 1] > 0)
    if not rr.size:
        raise ValueError("no burnable pixel near the ignition point")
    k = np.argmin((rr + max(r - max_px, 0) - r) ** 2 + (cc + max(c - max_px, 0) - c) ** 2)
    return int(rr[k] + max(r - max_px, 0)), int(cc[k] + max(c - max_px, 0))


def cell_arrival(t_px: np.ndarray, tr: rasterio.Affine, cell: float) -> pd.Series:
    """Piksel varış saatleri → 250 m hücre başına en erken varış."""
    rr, cc = np.nonzero(np.isfinite(t_px))
    xs, ys = rasterio.transform.xy(tr, rr, cc)
    key = cell_key(np.asarray(xs), np.asarray(ys), cell)
    return pd.Series(t_px[rr, cc]).groupby(key.to_numpy()).min()


def calibrate(cfg: dict) -> dict:
    sc, cell = cfg["scenario"], cfg["grid"]["cell_m"]
    out = {}
    for name, area in areas("wildfire").items():
        if area.role == "scenario":
            continue
        prog = pd.read_csv(OUT / f"{name}_progression.csv").set_index("cell_id")
        t0 = pd.Timestamp(area.event.origin_utc)
        hot = load_hotspots(FIRMS, area.polygon(4326), t0 - pd.Timedelta(hours=12),
                            pd.Timestamp(area.event.end_utc)).to_crs(area.crs)
        h = ((hot.t - t0).dt.total_seconds() / 3600).to_numpy()
        first = hot[h <= h.min() + sc["calib_ignition_h"]]
        fuel, tr, _ = fuel_raster(area, sc)
        ign = snap_burnable(fuel, to_rc(tr, first.geometry.x.mean(), first.geometry.y.mean()))
        obs = prog[(prog.effis_frac >= sc["calib_min_effis"]) & prog.first_h.notna()].first_h - h.min()
        obs = obs[obs > 0]
        best, iso = None, None
        r_grid = np.geomspace(20, 5000, 200)  # m/saat
        for lb in sc["calib_lb"]:
            dirs = [0.0] if lb == 1.0 else np.arange(0, 360, sc["calib_dir_step_deg"])
            for d in dirs:
                unit = cell_arrival(arrival_time(fuel, sc["res_m"], [ign], 1.0, lb, float(d)), tr, cell)
                u = unit.reindex(obs.index).to_numpy()
                ok = np.isfinite(u)
                err = np.median(np.abs(u[ok][None, :] / r_grid[:, None] - obs.to_numpy()[ok][None, :]), axis=1)
                k = int(np.argmin(err))
                fit = {"lb": lb, "wind_to_deg": float(d), "r_head_m_per_h": round(float(r_grid[k]), 1),
                       "median_abs_error_h": round(float(err[k]), 2), "cells": int(ok.sum())}
                if lb == 1.0:
                    iso = fit
                if best is None or fit["median_abs_error_h"] < best["median_abs_error_h"]:
                    best = fit
        out[name] = {"best": best, "isotropic": iso, "observed_cells": len(obs),
                     "observed_median_h": round(float(obs.median()), 1),
                     "ignition_detections": len(first)}
        print(name, json.dumps(out[name]), flush=True)
    bests = [v["best"] for v in out.values()]
    pooled = {"r_head_m_per_h": round(float(np.median([b["r_head_m_per_h"] for b in bests])), 1),
              "lb": float(np.median([b["lb"] for b in bests]))}
    return {"fires": out, "pooled": pooled}


def run_scenario(area: Area, cfg: dict, params: dict) -> dict:
    sc, cell = cfg["scenario"], cfg["grid"]["cell_m"]
    t0, t_end = pd.Timestamp(area.event.origin_utc), pd.Timestamp(area.event.end_utc)
    horizon = (t_end - t0).total_seconds() / 3600
    fuel, tr, crs = fuel_raster(area, sc)
    lon, lat = area.scenario["ignition_lonlat"]
    p = gpd.GeoSeries(gpd.points_from_xy([lon], [lat]), crs=4326).to_crs(crs).iloc[0]
    ign = snap_burnable(fuel, to_rc(tr, p.x, p.y))
    t_px = arrival_time(fuel, sc["res_m"], [ign], params["r_head_m_per_h"], params["lb"], area.scenario["wind_to_deg"])
    t_px[t_px > horizon] = np.inf
    prof = {"driver": "GTiff", "height": t_px.shape[0], "width": t_px.shape[1], "count": 1, "dtype": "float32",
            "crs": crs, "transform": tr, "nodata": -1, "compress": "deflate"}
    with rasterio.open(OUT / f"{area.name}_arrival.tif", "w", **prof) as dst:
        dst.write(np.where(np.isfinite(t_px), t_px, -1).astype(np.float32), 1)

    grid = make_grid(area.polygon(crs), cell, crs)
    first = grid.cell_id.map(cell_arrival(t_px, tr, cell))
    prog = pd.DataFrame({"cell_id": grid.cell_id, "first_h": first.round(2), "last_h": np.nan,
                         "n_detections": first.notna().astype(int), "effis_frac": np.nan, "dnbr_frac": np.nan})
    prog.to_csv(OUT / f"{area.name}_progression.csv", index=False)
    # gözlem: yangının ulaştığı her hücrenin merkezinde, ulaştığı anda bir tespit
    reached = grid[first.notna().to_numpy()]
    c = reached.geometry.centroid.to_crs(4326)
    hot = pd.DataFrame({"longitude": c.x.round(6), "latitude": c.y.round(6),
                        "t": (t0 + pd.to_timedelta(first[first.notna()].to_numpy(), unit="h")).strftime("%Y-%m-%dT%H:%M:%SZ")})
    hot.sort_values("t").to_csv(OUT / f"{area.name}_hotspots.csv", index=False)
    burnable = float((fuel > 0).mean())
    ha = {h: round(float((t_px <= h).sum()) * sc["res_m"] ** 2 / 1e4) for h in (6, 12, 24, 48, int(horizon))}
    return {"params": params, "wind_to_deg": area.scenario["wind_to_deg"], "ignition_lonlat": [lon, lat],
            "burnable_share": round(burnable, 3), "burnt_ha_by_h": ha, "cells_reached": int(first.notna().sum()),
            "cells": len(grid)}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-calibration", action="store_true")
    a = ap.parse_args()
    cfg = tomllib.loads((ROOT / "configs/fire.toml").read_text(encoding="utf-8"))
    rep = json.loads(REPORT.read_text(encoding="utf-8")) if REPORT.exists() else {}
    if not a.skip_calibration or "calibration" not in rep:
        rep["calibration"] = calibrate(cfg)
        REPORT.write_text(json.dumps(rep, indent=1, ensure_ascii=False), encoding="utf-8")
    params = rep["calibration"]["pooled"]
    print("ayar", params, flush=True)
    rep["scenarios"] = {}
    for name, area in areas("wildfire").items():
        if area.role == "scenario" and area.scenario:
            rep["scenarios"][name] = run_scenario(area, cfg, params)
            print(name, json.dumps(rep["scenarios"][name], ensure_ascii=False), flush=True)
    REPORT.write_text(json.dumps(rep, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
