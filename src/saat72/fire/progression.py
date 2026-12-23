"""Uydu sıcak noktalarından (NASA FIRMS) yangın ilerleyişi: hücreye yangının ilk ulaştığı saat.

Her sıcak nokta, algılayıcının piksel boyutunun yarısı yarıçaplı bir daire kabul edilir
(VIIRS 375 m → 190 m, MODIS 1 km → 500 m). Bir hücrenin varış saati, hücreye değen ilk tespittir.
"""

from __future__ import annotations

from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

FOOTPRINT_M = {"VIIRS": 190.0, "MODIS": 500.0, "SCENARIO": 100.0}


def load_hotspots(paths: list[Path], poly_4326, start: pd.Timestamp, end: pd.Timestamp,
                  min_confidence: dict | None = None) -> gpd.GeoDataFrame:
    """FIRMS ülke CSV'leri → bölge ve zaman penceresindeki tespitler (düşük güven hariç)."""
    frames = []
    for p in paths:
        d = pd.read_csv(p)
        d["t"] = pd.to_datetime(d.acq_date + " " + d.acq_time.astype(str).str.zfill(4), format="%Y-%m-%d %H%M",
                                utc=True)
        d["sensor"] = d["instrument"].str.upper()
        conf = d["confidence"].astype(str)
        # VIIRS: l/n/h; MODIS: 0-100 → düşük güvenli tespitler atılır
        low = conf.eq("l") | (pd.to_numeric(conf, errors="coerce") < (min_confidence or {}).get("MODIS", 30))
        frames.append(d[~low & (d.t >= start) & (d.t <= end)])
    d = pd.concat(frames, ignore_index=True)
    g = gpd.GeoDataFrame(d, geometry=gpd.points_from_xy(d.longitude, d.latitude), crs=4326)
    return g[g.within(poly_4326)].reset_index(drop=True)


def scenario_hotspots(path: Path, start: pd.Timestamp, end: pd.Timestamp) -> gpd.GeoDataFrame:
    """Senaryo yangınının gözlemleri (scripts/fire_scenario.py): FIRMS tablosuyla aynı sütunlar (t, sensor)."""
    d = pd.read_csv(path)
    d["t"] = pd.to_datetime(d["t"], utc=True)
    d["sensor"] = "SCENARIO"
    d = d[(d.t >= start) & (d.t <= end)]
    return gpd.GeoDataFrame(d, geometry=gpd.points_from_xy(d.longitude, d.latitude), crs=4326).reset_index(drop=True)


def arrival_hours(grid: gpd.GeoDataFrame, hot: gpd.GeoDataFrame, t0: pd.Timestamp) -> pd.DataFrame:
    """Hücre başına ilk/son tespit saati (t0'dan itibaren, saat) ve tespit sayısı; tespit yoksa NaN."""
    h = hot.to_crs(grid.crs).copy()
    h["geometry"] = [p.buffer(FOOTPRINT_M.get(s, 500.0)) for p, s in zip(h.geometry, h.sensor)]
    j = gpd.sjoin(grid[["cell_id", "geometry"]], h[["t", "geometry"]], predicate="intersects")
    hrs = (j["t"] - t0).dt.total_seconds() / 3600
    agg = hrs.groupby(j["cell_id"]).agg(["min", "max", "count"])
    out = pd.DataFrame({"cell_id": grid["cell_id"]}).set_index("cell_id")
    out["first_h"] = agg["min"]
    out["last_h"] = agg["max"]
    out["n_detections"] = agg["count"].reindex(out.index).fillna(0).astype(int)
    return out.reset_index()


def burnt_by(first_h: np.ndarray, t: float) -> np.ndarray:
    """t saatine kadar yangının ulaştığı hücreler."""
    first_h = np.asarray(first_h, float)
    return np.isfinite(first_h) & (first_h <= t)   # tespiti olmayan hücre hiçbir zaman yanmış sayılmaz
