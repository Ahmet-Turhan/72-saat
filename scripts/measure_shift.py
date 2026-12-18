"""Seçilen bölgelerde Maxar öncesi/sonrası görüntü kaymasını ölçer (faz korelasyonu).

Her bölgede EMS bina noktaları etrafından rastgele pencereler alınır; aynı pencere öncesi ve sonrası
görüntüden okunur (sonrasının ızgarasına yeniden örneklenir) ve alt-piksel kayma metre cinsinden hesaplanır.
Çıktı: reports/shift_measurement.csv + konsol özeti.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from zipfile import ZipFile

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform as warp_transform
from rasterio.windows import from_bounds
from scipy.ndimage import shift as ndi_shift
from skimage.registration import phase_cross_correlation

QUAKE = pd.Timestamp("2023-02-06T01:17:00Z")
REGIONS = {"AOI10": "Islahiye", "AOI11": "Antakya", "AOI04": "Kahramanmaras", "AOI06": "Osmaniye", "AOI02": "Adiyaman"}
HALF = 160.0  # pencere yarı genişliği (m) → 320 m kare
N_SAMPLES = 12
MIN_VALID = 0.98  # penceredeki geçerli piksel oranı alt sınırı
RAW = Path("data/raw")


def ems_points(aoi: str) -> gpd.GeoDataFrame:
    inv = gpd.read_file(RAW / "ems/aoi_inventory.geojson")
    inv = inv[inv.aoi == aoi]
    rank = inv["product"].map(lambda p: 0 if p == "PRODUCT" else int(p[-2:]))
    z = RAW / "ems/zips" / inv.loc[rank.idxmax(), "file"]
    parts = [gpd.read_file(f"zip://{z.as_posix()}!{n}") for n in ZipFile(z).namelist()
             if re.search(r"_builtUp[AP]_r\d+_v\d+\.shp$", n)]
    g = pd.concat(parts, ignore_index=True)
    g["geometry"] = g.geometry.representative_point()
    return g.to_crs(4326)


def gray(a: np.ndarray) -> np.ndarray:
    g = a[:3].astype("float32").mean(axis=0)
    return (g - g.mean()) / (g.std() + 1e-6)


def ncc(a: np.ndarray, b: np.ndarray) -> float:
    # normalize çapraz korelasyon (kenar şeridi hariç)
    m = (slice(40, -40), slice(40, -40))
    a, b = a[m] - a[m].mean(), b[m] - b[m].mean()
    return float((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + 1e-6))


def main(selected: list[str]) -> None:
    mx = gpd.read_file(RAW / "maxar/inventory.geojson")
    mx["t"] = pd.to_datetime(mx["datetime"], utc=True)
    rows = []
    for aoi, name in ((a, REGIONS[a]) for a in selected):
        pts = ems_points(aoi)
        # sadece hem öncesi hem sonrası karesi olan noktalar
        pre_all, post_all = mx[mx.t < QUAKE], mx[mx.t >= QUAKE]
        ok = pts[pts.intersects(pre_all.union_all()) & pts.intersects(post_all.union_all())]
        sample = ok.sample(min(N_SAMPLES, len(ok)), random_state=72)
        for _, p in sample.iterrows():
            pre = pre_all[pre_all.contains(p.geometry)].sort_values("t").iloc[-1]   # en son öncesi
            post = post_all[post_all.contains(p.geometry)].sort_values("t").iloc[0]  # en erken sonrası
            with rasterio.open(post.visual_href) as dst, rasterio.open(pre.visual_href) as src:
                x, y = warp_transform("EPSG:4326", dst.crs, [p.geometry.x], [p.geometry.y])
                win = from_bounds(x[0] - HALF, y[0] - HALF, x[0] + HALF, y[0] + HALF, dst.transform)
                a_post = dst.read(window=win, boundless=True)
                if src.crs == dst.crs:  # aynı projeksiyon: aynı sınırları sonrası boyutuna örnekleyerek oku
                    pwin = from_bounds(x[0] - HALF, y[0] - HALF, x[0] + HALF, y[0] + HALF, src.transform)
                    a_pre = src.read(window=pwin, boundless=True, out_shape=a_post.shape, resampling=Resampling.bilinear)
                else:
                    with WarpedVRT(src, crs=dst.crs, transform=dst.transform, width=dst.width, height=dst.height) as vrt:
                        a_pre = vrt.read(window=win)
                res = abs(dst.transform.a)
            valid = min((a_pre[:3].max(axis=0) > 0).mean(), (a_post[:3].max(axis=0) > 0).mean())
            if valid < MIN_VALID:
                continue  # kare kenarı / boş piksel: ölçüm güvenilmez
            g_post, g_pre = gray(a_post), gray(a_pre)
            hann = np.outer(np.hanning(g_post.shape[0]), np.hanning(g_post.shape[1]))  # kenar etkisini azaltır
            shift, _, _ = phase_cross_correlation(g_post * hann, g_pre * hann, upsample_factor=10)
            before, after = ncc(g_post, g_pre), ncc(g_post, ndi_shift(g_pre, shift, order=1))
            dy, dx = shift * res
            rows.append({"region": name, "pre_date": str(pre.t)[:10], "post_date": str(post.t)[:16],
                         "pre_offnadir": round(pre.off_nadir, 1), "post_offnadir": round(post.off_nadir, 1),
                         "res_m": round(res, 2), "dx_m": round(dx, 2), "dy_m": round(dy, 2),
                         "shift_m": round(float(np.hypot(dx, dy)), 2), "ncc_before": round(before, 2), "ncc_after": round(after, 2),
                         "reliable": after >= 0.3 and after >= before - 0.01,
                         "damage": p["damage_gra"]})
    df = pd.DataFrame(rows)
    out = Path("reports/shift_measurement.csv")
    if out.exists():  # önceki bölgelerin ölçümlerini koru
        old = pd.read_csv(out)
        df = pd.concat([old[~old.region.isin(df.region.unique())], df], ignore_index=True)
    df.to_csv(out, index=False)
    print("\nTüm ölçümler:\n", df.groupby("region")["shift_m"].describe()[["count", "50%", "min", "max"]].round(2))
    ok = df[df.reliable]
    print("\nGüvenilir ölçümler:\n", ok.groupby("region")[["shift_m", "dx_m", "dy_m", "ncc_after"]].median().round(2),
          "\n", ok.groupby("region").size())


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1:] or list(REGIONS)[:3])
