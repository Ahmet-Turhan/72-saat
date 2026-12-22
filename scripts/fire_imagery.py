"""Yangın bölgeleri için Sentinel-2 L2A öncesi/sonrası sahne seçimi ve 10 m'lik bant yığını.

Kaynak: Element 84 Earth Search (sentinel-2-c1-l2a, hesapsız COG; yalnız bölge penceresi okunur).
Seçim: yangın başlangıcından önceki son ve yangın bitişinden sonraki ilk tarih; bölge içinde
bulut/gölge/boş piksel oranı eşiğin altında olmalı (SCL, 60 m'de kontrol).

Çıktı: data/raw/s2/<bölge>/{pre,post}.tif (12 bant, yansıma×10000, int16; + SCL bandı)
       data/raw/s2/<bölge>/selection.json (seçilen ve aday tarihler)
Kullanım: python -I scripts/fire_imagery.py [--regions Marmaris ...]
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import rasterio
import rasterio.features
from pystac_client import Client
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import Resampling

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from saat72.regions import Area, areas

STAC = "https://earth-search.aws.element84.com/v1"
COLLECTION = "sentinel-2-c1-l2a"
# CEMS Wildfire veri setiyle aynı 12 bant (B10 yok)
BANDS = [("coastal", "B01"), ("blue", "B02"), ("green", "B03"), ("red", "B04"), ("rededge1", "B05"),
         ("rededge2", "B06"), ("rededge3", "B07"), ("nir", "B08"), ("nir08", "B8A"), ("nir09", "B09"),
         ("swir16", "B11"), ("swir22", "B12")]
SCL_BAD = {0, 1, 3, 8, 9, 10, 11}  # boş, doygun, bulut gölgesi, bulut (orta/yüksek), ince sirrus, kar
MAX_BAD = 0.02
WINDOW_DAYS = 45
OUT = ROOT / "data/raw/s2"

os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif")
os.environ.setdefault("GDAL_HTTP_MAX_RETRY", "5")
os.environ.setdefault("GDAL_HTTP_RETRY_DELAY", "2")


def grid(area: Area, res: float) -> tuple[rasterio.Affine, int, int]:
    x0, y0, x1, y1 = area.polygon(area.crs).bounds
    x0, y1 = np.floor(x0 / res) * res, np.ceil(y1 / res) * res
    w, h = int(np.ceil((x1 - x0) / res)), int(np.ceil((y1 - y0) / res))
    return from_origin(x0, y1, res, res), w, h


def read_mosaic(items: list, asset: str, crs: str, tr, w: int, h: int, resampling: Resampling) -> np.ndarray:
    """Aynı günün karolarını hedef ızgaraya taşır; ilk geçerli değer kalır (0 = boş)."""
    out = np.zeros((h, w), np.float32)
    for it in items:
        a = it.assets[asset]
        # WarpedVRT yalnız hedef ızgaranın düştüğü blokları (gerekirse küçültmede ön izleme katmanını) okur
        with rasterio.open(a.href) as src, WarpedVRT(src, crs=crs, transform=tr, width=w, height=h,
                                                     resampling=resampling, src_nodata=0, nodata=0) as vrt:
            dst = vrt.read(1).astype(np.float32)
        fill = (out == 0) & (dst != 0)
        out[fill] = dst[fill]
    return out


def by_date(items: list) -> dict[str, list]:
    d: dict[str, list] = {}
    for it in items:
        d.setdefault(it.datetime.strftime("%Y-%m-%d"), []).append(it)
    return dict(sorted(d.items()))


def bad_fraction(items: list, area: Area) -> float:
    tr, w, h = grid(area, 60.0)
    scl = read_mosaic(items, "scl", area.crs, tr, w, h, Resampling.nearest).astype(np.uint8)
    inside = rasterio.features.geometry_mask([area.polygon(area.crs)], (h, w), tr, invert=True)
    return float(np.isin(scl[inside], list(SCL_BAD)).mean())


def stack(items: list, area: Area, path: Path) -> None:
    tr, w, h = grid(area, 10.0)
    arr = np.zeros((len(BANDS) + 1, h, w), np.int16)
    for i, (asset, _) in enumerate(BANDS):
        rb = items[0].assets[asset].extra_fields["raster:bands"][0]
        dn = read_mosaic(items, asset, area.crs, tr, w, h, Resampling.bilinear)
        refl = np.where(dn > 0, dn * rb["scale"] + rb["offset"], np.nan)    # ofsetli yansıma
        arr[i] = np.where(np.isfinite(refl), np.clip(refl * 10000, -1000, 32000), -9999).astype(np.int16)
    arr[-1] = read_mosaic(items, "scl", area.crs, tr, w, h, Resampling.nearest).astype(np.int16)
    prof = {"driver": "GTiff", "width": w, "height": h, "count": arr.shape[0], "dtype": "int16", "crs": area.crs,
                "transform": tr, "nodata": -9999, "compress": "deflate", "predictor": 2, "tiled": True}
    with rasterio.open(path, "w", **prof) as dst:
        dst.write(arr)
        for i, (_, name) in enumerate(BANDS, 1):
            dst.set_band_description(i, name)
        dst.set_band_description(len(BANDS) + 1, "SCL")
        dst.update_tags(scale="0.0001 (reflectance x 10000, offset already applied)",
                        items=",".join(it.id for it in items))


def run(name: str, area: Area, client: Client) -> dict:
    ev = area.event
    t0 = datetime.fromisoformat(ev.origin_utc)
    t1 = datetime.fromisoformat(ev.end_utc or ev.origin_utc)
    poly = area.polygon(4326)
    span = f"{(t0 - timedelta(days=WINDOW_DAYS)):%Y-%m-%d}/{(t1 + timedelta(days=WINDOW_DAYS)):%Y-%m-%d}"
    items = list(client.search(collections=[COLLECTION], intersects=poly.__geo_interface__, datetime=span,
                               query={"eo:cloud_cover": {"lt": 40}}).items())
    days = by_date(items)
    cands = []
    for day, its in days.items():
        when = min(i.datetime for i in its)
        cands.append({"date": day, "utc": when.isoformat(),
                      "phase": "pre" if when < t0 else ("post" if when > t1 else "during")})
    # yalnız gerektiği kadar tarih kontrol edilir: öncesi sondan geriye, sonrası baştan ileriye
    sel = {}
    for phase, order in (("pre", reversed), ("post", iter)):
        for c in order([c for c in cands if c["phase"] == phase]):
            c["bad"] = round(bad_fraction(days[c["date"]], area), 4)
            if c["bad"] <= MAX_BAD:
                sel[phase] = c
                break
    if len(sel) < 2:
        sys.exit(f"{name}: uygun sahne yok ({sorted(sel)})")
    d = OUT / name
    d.mkdir(parents=True, exist_ok=True)
    for k, c in sel.items():
        stack(days[c["date"]], area, d / f"{k}.tif")
        c["items"] = [i.id for i in days[c["date"]]]
    res = {"area": name, "collection": COLLECTION, "fire_start_utc": ev.origin_utc, "fire_end_utc": ev.end_utc,
           "max_bad_fraction": MAX_BAD, "selected": sel, "candidates": cands}
    (d / "selection.json").write_text(json.dumps(res, indent=2), encoding="utf-8")
    return res


def main() -> None:
    fires = areas("wildfire")
    ap = argparse.ArgumentParser()
    ap.add_argument("--regions", nargs="+", default=list(fires))
    a = ap.parse_args()
    client = Client.open(STAC)
    for name in a.regions:
        r = run(name, fires[name], client)
        s = r["selected"]
        print(f"{name}: öncesi {s['pre']['date']} (kötü %{100 * s['pre']['bad']:.1f}), "
              f"sonrası {s['post']['date']} (kötü %{100 * s['post']['bad']:.1f}), "
              f"{len(r['candidates'])} aday tarih", flush=True)


if __name__ == "__main__":
    main()
