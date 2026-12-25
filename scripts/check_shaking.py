"""Sarsıntı tahmini sınavı: formül, bölgede hissedilmiş depremlerin halk bildirimleriyle (USGS "Did You Feel It?") karşılaştırılır.

Formül: Allen, Wald ve Worden (2012), odak uzaklığı sürümü. Sonuç: dar aralık tutmadı (D-040), ekranda ±2 derecelik aralık gösterilir (D-044). Her deprem sırayla dışarıda bırakılır:
düzeltme payı ve aralık genişliği diğer depremlerden bulunur, dışarıda kalanda sınanır. Bildirimler 10 km'lik karelerin ortalamasıdır.
Zemin: 1957 Fethiye ShakeMap ızgarasındaki Vs30 (USGS, yaklaşık 1,6 km).
Çıktı: reports/shaking_check.csv (deprem başına) ve ekrana özet.
Kullanım: python -I scripts/check_shaking.py
"""

from __future__ import annotations

import csv
import json
import math
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]

RAW = ROOT / "data/raw/dyfi"
API = "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson"
REGION = "&starttime=2005-01-01&minlatitude=34.8&maxlatitude=39.3&minlongitude=25.5&maxlongitude=31.5&minmagnitude=5&producttype=dyfi"
GRID = "https://earthquake.usgs.gov/product/shakemap/iscgem886445/atlas/1594358898145/download/grid.xml"
MIN_FELT, MIN_RESPONSES, MAX_KM, MAX_DEPTH = 25, 3, 200, 90
TARGET = 0.8                       # bildirimlerin en az bu kadarı aralığa düşmeli


def intensity(mag: float, depth_km: float, km: float) -> float:
    """Beklenen şiddet (MMI), zemin etkisi hariç."""
    r, rm = math.hypot(km, depth_km), -0.209 + 2.042 * math.exp(mag - 5)
    return 2.085 + 1.428 * mag - 1.402 * math.log(math.hypot(r, rm)) + (0.078 * math.log(r / 50) if r > 50 else 0)


def _get(url: str, to: Path) -> Path:
    if not to.exists():
        to.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=60) as r:
            to.write_bytes(r.read())
    return to


def _event(f: dict) -> dict | None:
    eid, p = f["id"], f["properties"]
    detail = json.loads(_get(f"{API}&eventid={eid}", RAW / f"{eid}.json").read_text(encoding="utf-8"))
    files = detail["properties"]["products"].get("dyfi", [{}])[0].get("contents", {})
    if "dyfi_geo_10km.geojson" not in files:
        return None
    obs = json.loads(_get(files["dyfi_geo_10km.geojson"]["url"], RAW / f"{eid}_10km.json").read_text(encoding="utf-8"))
    lon, lat, depth = f["geometry"]["coordinates"]
    rows = []
    for c in obs["features"]:
        if c["properties"]["nresp"] >= MIN_RESPONSES:
            ring = np.array(c["geometry"]["coordinates"][0])[:4]
            rows.append((*ring.mean(axis=0), c["properties"]["cdi"]))
    return {"id": eid, "place": p["place"], "mag": p["mag"], "lon": lon, "lat": lat, "depth": depth, "obs": np.array(rows)} if rows else None


def _vs30() -> tuple[np.ndarray, dict]:
    text = _get(GRID, RAW / "vs30_grid.xml").read_text(encoding="utf-8")
    spec = {k: float(v) for k, v in re.findall(r'(\w+)="([-\d.]+)"', re.search(r"<grid_specification[^>]*>", text)[0])}
    names = re.findall(r'<grid_field index="\d+" name="(\w+)"', text)
    data = np.fromstring(re.search(r"<grid_data>(.*?)</grid_data>", text, re.DOTALL)[1], sep=" ").reshape(-1, len(names))
    return data[:, names.index("SVEL")].reshape(int(spec["nlat"]), int(spec["nlon"])), spec


def _site(grid: np.ndarray, s: dict, lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    i = np.round((s["lat_max"] - lat) / s["nominal_lat_spacing"]).astype(int)
    j = np.round((lon - s["lon_min"]) / s["nominal_lon_spacing"]).astype(int)
    ok = (i >= 0) & (i < grid.shape[0]) & (j >= 0) & (j < grid.shape[1])
    return np.where(ok, grid[np.clip(i, 0, grid.shape[0] - 1), np.clip(j, 0, grid.shape[1] - 1)], np.nan)


def main() -> None:
    listing = json.loads(_get(API + REGION, RAW / "events.json").read_text(encoding="utf-8"))["features"]
    wanted = [f for f in listing if (f["properties"]["felt"] or 0) >= MIN_FELT and f["geometry"]["coordinates"][2] <= MAX_DEPTH]
    with ThreadPoolExecutor(6) as ex:
        events = [e for e in ex.map(_event, wanted) if e]
    grid, spec = _vs30()
    ev, dist, mag, depth, obs, pred, vs = [], [], [], [], [], [], []
    for k, e in enumerate(events):
        x, y, c = e["obs"].T
        km = np.hypot((x - e["lon"]) * 111.32 * np.cos(np.radians(e["lat"])), (y - e["lat"]) * 111.32)
        near = km <= MAX_KM
        ev += [k] * near.sum()
        dist += list(km[near])
        mag += [e["mag"]] * near.sum()
        depth += [e["depth"]] * near.sum()
        obs += list(c[near])
        pred += [intensity(e["mag"], e["depth"], d) for d in km[near]]
        vs += list(_site(grid, spec, x[near], y[near]))
    ev, dist, mag, obs, pred, vs, depth = map(np.array, (ev, dist, mag, obs, pred, vs, depth))
    soft = np.where(np.isfinite(vs), np.log(vs / 600), 0.0)
    used = np.unique(ev)
    weight = 1 / np.bincount(ev)[ev]                        # çok bildirimli deprem sonucu tek başına belirlemesin
    R = np.hypot(dist, depth)

    def fit(cols: list[np.ndarray], y: np.ndarray, t: np.ndarray) -> np.ndarray:
        A = np.column_stack([np.ones(len(y)), *cols])
        w = np.sqrt(weight[t])
        return A @ np.linalg.lstsq(A[t] * w[:, None], y[t] * w, rcond=None)[0]

    def quantile(v: np.ndarray, w: np.ndarray, q: float) -> float:
        o = np.argsort(v)
        return float(v[o][np.searchsorted(np.cumsum(w[o]) / w.sum(), q)])

    models = {"formül": lambda t: pred, "formül + pay": lambda t: pred + np.average((obs - pred)[t], weights=weight[t]),
              "formül + pay + zemin": lambda t: pred + fit([soft], obs - pred, t),
              "yalnız uzaklık": lambda t: fit([np.log(R)], obs, t), "sabit": lambda t: fit([], obs, t)}
    print(f"{len(used)} deprem, {len(obs)} kare; bildirilen şiddet {obs.min():.1f}–{obs.max():.1f}")
    out = {}
    for name, m in models.items():
        err, cover, wide = np.zeros(len(obs)), np.zeros(len(obs), bool), []
        for k in used:
            t = ev != k
            p = m(t)
            half = quantile(np.abs(obs - p)[t], weight[t], 0.85)
            err[~t], cover[~t] = (obs - p)[~t], np.abs(obs - p)[~t] <= half
            wide.append(half)
        out[name] = (err, cover)
        strong = pred >= 5
        one = np.abs(err) <= 1
        print(f"{name:22} ort. mutlak hata {np.average(np.abs(err), weights=weight):.2f} | sapma {np.average(err, weights=weight):+.2f} | "
              f"±{np.mean(wide):.2f} aralığa düşen %{100 * np.average(cover, weights=weight):.0f} | ±1 içinde %{100 * np.average(one, weights=weight):.0f} | "
              f"tahmin ≥5 olan {strong.sum()} karede hata {np.abs(err[strong]).mean():.2f}, sapma {err[strong].mean():+.2f}")
        print(f"{'':22} tahmin ≥5 olan karelerde aralığa düşen %{100 * cover[strong].mean():.0f}")
    # kuvvetli sarsıntı: aralık yalnız diğer depremlerin kuvvetli karelerinden bulunursa ne kadar geniş olmalı?
    strong = pred >= 5
    err = obs - pred
    for q in (0.8, 0.85, 0.9):
        held, wide = np.zeros(len(obs), bool), []
        for k in used:
            t, own = strong & (ev != k), strong & (ev == k)
            if own.any():
                half = quantile(np.abs(err[t]), np.ones(t.sum()), q)
                held[own] = np.abs(err[own]) <= half
                wide.append(half)
        print(f"tahmin ≥5: aralık ±{np.mean(wide):.2f} ({min(wide):.2f}–{max(wide):.2f}) → içine düşen %{100 * held[strong].mean():.0f} ({strong.sum()} kare, {len(np.unique(ev[strong]))} deprem)")
    for a, b in ((0, 5), (5, 6), (6, 11)):
        i = (pred >= a) & (pred < b)
        if i.any():
            print(f"tahmin {a}–{b}: {i.sum()} kare; {', '.join(f'±{h} içinde %{100 * (np.abs(err[i]) <= h).mean():.0f}' for h in (1, 1.5, 2))}; bildirilen daha düşük %{100 * (err[i] < 0).mean():.0f}; en büyük fark {err[i].min():+.1f} / {err[i].max():+.1f}")
    # ekrandaki gösterim: tahmin ≥5 ise ±2, değilse ±1,5; tam dereceye yuvarlanır
    half = np.where(strong, 2.0, 1.5)
    shown = (np.round(obs) >= np.round(pred - half)) & (np.round(obs) <= np.round(pred + half))
    print(f"ekrandaki aralık: bütün kareler %{100 * shown.mean():.0f}, tahmin ≥5 %{100 * shown[strong].mean():.0f}, M ≥ 6 %{100 * shown[mag >= 6].mean():.0f}; en büyük deprem M {mag.max()}")
    # sıra: aynı depremde, uzaklıkları belirgin farklı iki kareden yakın olanda daha mı kuvvetli hissedilmiş?
    for factor in (1.5, 2, 3):
        right = total = 0.0
        share = []
        for k in used:
            i = np.flatnonzero(ev == k)
            a, b = np.meshgrid(i, i)
            pair = (R[b] >= factor * R[a]) & (np.abs(obs[a] - obs[b]) >= 0.5)
            if pair.sum():
                share.append((obs[a] > obs[b])[pair].mean())
                right, total = right + (obs[a] > obs[b])[pair].sum(), total + pair.sum()
        print(f"uzaklık farkı ≥{factor} kat: {total:.0f} çift, {len(share)} deprem; yakın olan daha kuvvetli %{100 * right / total:.0f} (deprem ortalaması %{100 * np.mean(share):.0f})")
    for lo, hi in ((0, 25), (25, 50), (50, 100), (100, 200)):
        for big in (False, True):
            i = (dist >= lo) & (dist < hi) & ((mag >= 6) == big)
            if i.sum() > 3:
                print(f"{'M≥6' if big else 'M<6'} {lo}-{hi} km: {i.sum()} kare, bildirilen ortanca {np.median(obs[i]):.1f} (%10–90: {np.quantile(obs[i], .1):.1f}–{np.quantile(obs[i], .9):.1f}), formül {np.median(pred[i]):.1f}")
    err, cover = out["formül + pay"]
    with (ROOT / "reports/shaking_check.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["event", "place", "magnitude", "depth_km", "cells", "mean_error", "mean_abs_error", "share_in_band"])
        for k in used:
            i, e = ev == k, events[k]
            w.writerow([e["id"], e["place"], e["mag"], e["depth"], i.sum(), f"{err[i].mean():.2f}", f"{np.abs(err[i]).mean():.2f}", f"{cover[i].mean():.2f}"])


if __name__ == "__main__":
    main()
