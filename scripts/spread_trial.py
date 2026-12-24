"""Yayılma denemesi: saatlik rüzgâr ve eğim, eski (sabit hızlı) modele göre ne kazandırıyor?

Her 12 saatte bir karar anı: son 12 saatte tespit edilen hücreler kaynak, daha önce yananlar kapalı; sonraki 24 saatin
varışı tahmin edilir ve FIRMS varışlarıyla karşılaştırılır. Ayar üç yangında yapılır, dördüncüsünde sınanır.
Gözlem 250 m hücre ve uydu geçişi (günde birkaç kez) çözünürlüğündedir: 1–3 saatlik varış doğrulanamaz.

Hava: data/raw/weather/<bölge>.json (Open-Meteo arşivi, ECMWF IFS analizi; gerçek tahmin değil).
Kullanım: python -I scripts/spread_trial.py  →  reports/spread_trial.json
"""

from __future__ import annotations

import itertools
import json
import sys
import tomllib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
import rasterio
from rasterio.enums import Resampling
from rasterio.warp import reproject

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))

FIRES = ["Marmaris", "Koycegiz", "BodrumMilas", "MilasNorth"]
CACHE = ROOT / "data/processed/fire/trial"
DEM = "/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif"
RES, CELL, HORIZON, ACTIVE, STEP = 125.0, 250.0, 24, 12.0, 12
NEAR_M = 5000.0                                    # yanmayan hücreler: kaynağa bu kadar yakın olanlar sayılır
SPEEDS = [20, 40, 80, 120, 180, 260, 400, 600]     # m/saat (rüzgârsız, düz arazide baş hızı)
WIND = [0.0, 0.3, 0.6, 1.0]                        # hız ∝ exp(WIND · rüzgâr/10 km/sa)
QUANT = (0.1, 0.9)
EXTEND = 4                                         # sıra ve aralık ölçümü: aynı 24 saatlik rüzgâr yinelenerek 96 saat


def prepare(name: str) -> None:
    """Yakıt, yükseklik, hücre gözlemi ve havayı tek dosyaya koyar."""
    from fire_scenario import fuel_raster

    from saat72.regions import areas
    area = areas("wildfire")[name]
    sc = tomllib.loads((ROOT / "configs/fire.toml").read_text(encoding="utf-8"))["scenario"] | {"res_m": RES}
    fuel, tr, crs = fuel_raster(area, sc)
    # ızgara 250 m hücrelerle hizalansın: kenar pikseller atılır
    r0 = round((tr.f % CELL) / RES) % 2
    c0 = round((-tr.c % CELL) / RES) % 2
    fuel = fuel[r0:, c0:]
    fuel = fuel[:fuel.shape[0] // 2 * 2, :fuel.shape[1] // 2 * 2]
    tr = tr * rasterio.Affine.translation(c0, r0)
    dem = np.full(fuel.shape, np.nan, np.float32)
    lo, la, hi_lo, hi_la = area.polygon(4326).bounds
    for lat, lon in itertools.product(range(int(la), int(hi_la) + 1), range(int(lo), int(hi_lo) + 1)):
        n = f"Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM"
        try:
            with rasterio.open(DEM.format(n=n)) as src:
                t = np.full(fuel.shape, np.nan, np.float32)
                reproject(rasterio.band(src, 1), t, dst_transform=tr, dst_crs=crs, dst_nodata=np.nan, resampling=Resampling.average)
                dem = np.where(np.isnan(dem), t, dem)
        except rasterio.errors.RasterioIOError:    # yalnız deniz olan karo yayımlanmaz
            continue
    prog = pd.read_csv(ROOT / f"data/processed/fire/{name}_progression.csv")
    xy = prog.cell_id.str.split("_", expand=True).astype(int)
    h, w = fuel.shape[0] // 2, fuel.shape[1] // 2
    r = (tr.f / CELL - 1 - xy[1]).round().astype(int)
    c = (xy[0] - tr.c / CELL).round().astype(int)
    ok = (r >= 0) & (r < h) & (c >= 0) & (c < w)
    obs = np.full((h, w), np.nan, np.float32)
    obs[r[ok], c[ok]] = prog.first_h[ok]
    wx = pd.DataFrame(json.loads((ROOT / f"data/raw/weather/{name}.json").read_text())["hourly"])
    t = (pd.to_datetime(wx.time, utc=True) - pd.Timestamp(area.event.origin_utc)).dt.total_seconds() / 3600
    CACHE.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(CACHE / f"{name}.npz", fuel=fuel, dem=np.nan_to_num(dem), obs=obs, wt=t, ws=wx.wind_speed_10m,
                        wd=(wx.wind_direction_10m + 180) % 360, cells_matched=[int(ok.sum()), len(prog)])


def windows(d: dict) -> list[float]:
    obs = d["obs"]
    last = np.nanmax(obs)
    return [t for t in np.arange(STEP, last, STEP)
            if ((obs > t) & (obs <= t + HORIZON)).sum() >= 10 and ((obs <= t) & (obs > t - ACTIVE)).sum() >= 3]


def _loss(pred: np.ndarray, obs: np.ndarray, near: np.ndarray) -> dict:
    """pred/obs: kaynaktan sonraki saat; ufku aşan = HORIZON. Yanan ve yanmayan hücreler eşit ağırlıklı."""
    hit, p = obs < HORIZON, np.minimum(pred, HORIZON)
    err_hit, err_miss = np.abs(p - obs)[hit].mean(), (HORIZON - p)[near & ~hit].mean()
    return {"loss": (err_hit + err_miss) / 2, "err_hit": err_hit, "n": int(hit.sum())}


def _order(pred: np.ndarray, obs: np.ndarray, near: np.ndarray) -> dict:
    """auc: yanacak/yanmayacak ayrımı; rho: yananların kendi içinde önce/sonra sırası (Spearman)."""
    hit = obs < HORIZON
    sel = hit | near
    rank, y = pd.Series(-pred[sel]).rank().to_numpy(), hit[sel]
    auc = (rank[y].sum() - y.sum() * (y.sum() + 1) / 2) / (y.sum() * (~y).sum())
    rho = pd.Series(pred[hit]).rank().corr(pd.Series(obs[hit]).rank())
    return {"auc": auc, "rho": 0.0 if np.isnan(rho) else rho}


def run_window(d: dict, t0: float, model: str, r0: float, cw: float, slope: bool,
               extend: int = 1) -> np.ndarray:
    from saat72.fire.spread import arrival_time_hourly
    obs2 = np.kron(d["obs"], np.ones((2, 2)))
    src = (obs2 <= t0) & (obs2 > t0 - ACTIVE)
    fuel = np.where((obs2 <= t0 - ACTIVE), 0.0, d["fuel"])
    fuel = np.where(src & (fuel <= 0), 0.5, fuel)   # gözlenen yangın hücresi yanabilir sayılır
    k = np.searchsorted(d["wt"], t0 + np.arange(HORIZON))
    ws, wd = d["ws"][k], d["wd"][k]
    if model == "old":                             # eski model: sabit hız, elips 1,5, günün ortalama rüzgâr yönü
        u, v = (ws * np.sin(np.radians(wd))).mean(), (ws * np.cos(np.radians(wd))).mean()
        wd, ws, cw = np.full(HORIZON, np.degrees(np.arctan2(u, v))), None, 0.0
    wd, ws = np.tile(wd, extend), None if ws is None else np.tile(ws, extend)
    a = arrival_time_hourly(fuel, RES, src, r0, wd, ws, cw, d["dem"] if slope else None)
    h, w = d["obs"].shape
    return np.nan_to_num(a, posinf=1e3).reshape(h, 2, w, 2).min(axis=(1, 3))


_D: dict = {}


def load(name: str) -> dict:
    if name not in _D:
        with np.load(CACHE / f"{name}.npz") as z:
            _D[name] = {k: z[k] for k in z.files}
    return _D[name]


def cases(d: dict):
    """Karar anları: (t0, gözlem, kaynağa uzaklık, değerlendirilen hücreler, yakındaki yanabilir hücreler)."""
    from scipy.ndimage import distance_transform_edt
    for t0 in windows(d):
        obs = np.where(np.isnan(d["obs"]), 1e3, d["obs"]) - t0
        dist = distance_transform_edt(~((obs <= 0) & (obs > -ACTIVE))) * CELL
        near = (dist <= NEAR_M) & (d["fuel"].reshape(obs.shape[0], 2, obs.shape[1], 2).max(axis=(1, 3)) > 0)
        yield float(t0), obs, dist, obs > 0, near       # yanmış hücreler değerlendirilmez


def evaluate(job: tuple) -> dict:
    name, model, r0, cw, slope = job
    d = load(name)
    rows = [_loss(run_window(d, t0, model, r0, cw, slope)[use], obs[use], near[use]) for t0, obs, _, use, near in cases(d)]
    return {"fire": name, "model": model, "r0": r0, "cw": cw, "slope": slope, "windows": len(rows),
            "cells": sum(r["n"] for r in rows)} | {k: float(np.mean([r[k] for r in rows])) for k in ("loss", "err_hit")}


def detail(job: tuple) -> dict:
    """Uzatılmış ufukla sıra ölçüleri ve yanan hücrelerde (tahmin, gözlem) çiftleri."""
    fold, name, model, r0, cw, slope = job
    d, rows, pairs = load(name), [], []
    for t0, obs, dist, use, near in cases(d):
        pred = dist if model == "distance" else run_window(d, t0, model, r0, cw, slope, EXTEND)
        rows.append(_order(pred[use], obs[use], near[use]))
        hit = use & (obs < HORIZON)
        pairs.append(np.c_[np.clip(pred[hit], 1, HORIZON * EXTEND), obs[hit]])
    return {"fold": fold, "fire": name, "model": model, "pairs": np.concatenate(pairs),
            **{k: float(np.mean([r[k] for r in rows])) for k in ("auc", "rho")}}


def band(train: list[np.ndarray], test: np.ndarray) -> dict:
    """Ayar yangınlarının log(gözlem/tahmin) dağılımı aralığı verir; sınama yangınında kapsama."""
    lo, hi = np.quantile(np.concatenate([np.log(np.maximum(q[:, 1], 1) / q[:, 0]) for q in train]), QUANT)
    p, o = test[:, 0], test[:, 1]
    return {"coverage": float(((o >= p * np.exp(lo)) & (o <= p * np.exp(hi))).mean()),
            "band_factor": [float(np.exp(lo)), float(np.exp(hi))],
            "median_abs_error_h": float(np.median(np.abs(np.minimum(p, HORIZON) - o)))}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    grid = CACHE / "grid.csv"
    with ProcessPoolExecutor(10) as ex:
        list(ex.map(prepare, [f for f in FIRES if not (CACHE / f"{f}.npz").exists()]))
        if not grid.exists():
            jobs = [(f, "old", r, 0.0, False) for f in FIRES for r in SPEEDS]
            jobs += [(f, "new", r, c, s) for f in FIRES for r in SPEEDS for c in WIND for s in (False, True)]
            pd.DataFrame(ex.map(evaluate, jobs)).to_csv(grid, index=False)
        res = pd.read_csv(grid)
        folds: dict = {f: {} for f in FIRES}
        jobs = [(f, f, "distance", 0, 0.0, False) for f in FIRES]
        for f in FIRES:
            for m in ("old", "new"):
                g = res[(res.model == m) & (res.fire != f)].groupby(["r0", "cw", "slope"]).loss.mean()
                r0, cw, slope = g.idxmin()
                r = res[(res.model == m) & (res.fire == f) & (res.r0 == r0) & (res.cw == cw) & (res.slope == slope)].iloc[0]
                folds[f][m] = {k: r[k].item() if hasattr(r[k], "item") else r[k] for k in res.columns if k not in ("fire", "model")}
                jobs += [(f, x, m, float(r0), float(cw), bool(slope)) for x in FIRES]
        det = list(ex.map(detail, jobs))
    for f in FIRES:
        for m in ("old", "new", "distance"):
            mine = next(q for q in det if (q["fold"], q["fire"], q["model"]) == (f, f, m))
            folds[f].setdefault(m, {}).update(auc=mine["auc"], rho=mine["rho"])
            if m != "distance":
                folds[f][m] |= band([q["pairs"] for q in det if q["fold"] == f and q["model"] == m and q["fire"] != f], mine["pairs"])
    (ROOT / "reports/spread_trial.json").write_text(json.dumps(folds, indent=1), encoding="utf-8")
    for f, v in folds.items():
        for m, x in v.items():
            print(f"{f:12s} {m:9s}", {k: [round(i, 2) for i in y] if isinstance(y, list) else round(y, 3) for k, y in x.items()}, flush=True)


if __name__ == "__main__":
    main()
