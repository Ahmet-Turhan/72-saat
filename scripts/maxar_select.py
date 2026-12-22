"""Çalışma bölgeleri için Maxar öncesi/sonrası karelerini seçer, boyutlarını ölçer ve (--download ile) indirir.

Her quadkey için: en son öncesi ve en erken sonrası çekim. Sadece EMS AOI'si ile kesişen kareler.
Çıktı: data/raw/maxar/selection.csv; indirme: data/raw/maxar/<bölge>/<pre|post>/<quadkey>_<katalog>.tif
Kullanım: uv run python -I scripts/maxar_select.py [--download]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import geopandas as gpd
import pandas as pd
import requests

QUAKE = pd.Timestamp("2023-02-06T01:17:00Z")
RAW = Path(__file__).resolve().parents[1] / "data" / "raw"
sys.path.insert(0, str(RAW.parents[1] / "scripts"))
from footprint_coverage import REGIONS  # EMS etiketli bölgeler (configs/regions.toml)


def select() -> pd.DataFrame:
    mx = gpd.read_file(RAW / "maxar/inventory.geojson")
    mx["t"] = pd.to_datetime(mx["datetime"], utc=True)
    aois = gpd.read_file(RAW / "ems/aoi_inventory.geojson").dissolve("aoi").reset_index()
    rows = []
    for aoi, name in REGIONS.items():
        geom = aois.loc[aois.aoi == aoi].geometry.iloc[0]
        hit = mx[mx.intersects(geom)]
        for qk, g in hit.groupby("quadkey"):
            pre, post = g[g.t < QUAKE].sort_values("t"), g[g.t >= QUAKE].sort_values("t")
            if pre.empty or post.empty:
                continue  # öncesi ya da sonrası yoksa kare işe yaramaz
            for phase, r in (("pre", pre.iloc[-1]), ("post", post.iloc[0])):
                rows.append({"region": name, "aoi": aoi, "quadkey": qk, "phase": phase,
                             "catalog_id": r.catalog_id, "datetime": r.datetime, "gsd": r.gsd,
                             "off_nadir": r.off_nadir, "href": r.visual_href})
    df = pd.DataFrame(rows)
    df["bytes"] = [int(requests.head(h, timeout=30).headers.get("Content-Length", 0)) for h in df.href]
    return df


def download(df: pd.DataFrame) -> None:
    for i, r in enumerate(df.itertuples(), 1):
        out = RAW / "maxar" / r.region / r.phase / f"{r.quadkey}_{r.catalog_id}.tif"
        if out.exists() and out.stat().st_size == r.bytes:
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_suffix(".part")
        with requests.get(r.href, stream=True, timeout=60) as resp:
            resp.raise_for_status()
            with tmp.open("wb") as fh:
                for chunk in resp.iter_content(1 << 22):
                    fh.write(chunk)
        tmp.replace(out)
        print(f"[{i}/{len(df)}] {out.relative_to(RAW)} {r.bytes / 1e6:.0f} MB", flush=True)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--download", action="store_true")
    args = ap.parse_args()
    csv = RAW / "maxar/selection.csv"
    df = pd.read_csv(csv) if csv.exists() else select()
    df.to_csv(csv, index=False)
    print(df.groupby(["region", "phase"]).agg(tiles=("quadkey", "size"), GB=("bytes", lambda b: b.sum() / 1e9)).round(2))
    print(f"Toplam: {df.bytes.sum() / 1e9:.2f} GB")
    if args.download:
        download(df)


if __name__ == "__main__":
    main()
