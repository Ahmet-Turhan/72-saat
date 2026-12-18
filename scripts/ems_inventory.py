"""Copernicus EMS EMSR648 grading paketlerinin envanteri.

Her paket için: AOI adı, ürün tipi (PRODUCT/MONIT), AOI poligonu, kullanılan görüntü tarih/sensör,
bina sayısı ve hasar sınıfı dağılımı. Çıktı: data/raw/ems/aoi_inventory.geojson + konsol özeti.
Kullanım: python scripts/ems_inventory.py data/raw/ems/zips
"""

from __future__ import annotations

import re
import sys
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

import geopandas as gpd
import pandas as pd


def read_layer(zpath: Path, layer: str) -> gpd.GeoDataFrame | None:
    names = [n for n in ZipFile(zpath).namelist() if re.search(rf"_{layer}_r\d+_v\d+\.shp$", n)]
    return gpd.read_file(f"zip://{zpath.as_posix()}!{names[0]}") if names else None


def damage_col(df: pd.DataFrame) -> str | None:
    return next((c for c in df.columns if c.lower() in ("damage_gra", "dmg_src_id", "obj_type") and "damage" in c.lower()), None) \
        or next((c for c in df.columns if "damage" in c.lower()), None)


def main(zdir: Path) -> None:
    rows, all_classes = [], Counter()
    for z in sorted(zdir.glob("*.zip")):
        m = re.search(r"(AOI\d+)_GRA_(PRODUCT|MONIT\d+)", z.name)
        aoi = read_layer(z, "areaOfInterestA")
        img = read_layer(z, "imageFootprintA")
        dmg = Counter()
        n_bld = 0
        for layer in ("builtUpA", "builtUpP"):
            b = read_layer(z, layer)
            if b is not None and len(b):
                col = damage_col(b)
                n_bld += len(b)
                if col:
                    dmg.update(b[col].astype(str))
        all_classes.update(dmg)
        img_info = ""
        if img is not None:
            cols = [c for c in img.columns if c != "geometry"]
            img_info = "; ".join(" | ".join(str(r[c]) for c in cols) for _, r in img.iterrows())
        rows.append({
            "aoi": m.group(1), "product": m.group(2), "file": z.name,
            "name": " / ".join(str(v) for v in aoi.drop(columns="geometry").iloc[0].values if isinstance(v, str))[:120],
            "n_buildings": n_bld, "damage": dict(dmg), "images": img_info[:400],
            "geometry": aoi.to_crs(4326).union_all(),
        })
    gdf = gpd.GeoDataFrame(rows, crs="EPSG:4326")
    gdf.assign(damage=gdf["damage"].astype(str)).to_file(zdir.parent / "aoi_inventory.geojson", driver="GeoJSON")
    pd.set_option("display.width", 250, "display.max_colwidth", 120)
    print(gdf[["aoi", "product", "name", "n_buildings"]].to_string())
    print("\nTüm hasar sınıfları:", dict(all_classes))
    print("\nÖrnek görüntü bilgisi:", rows[0]["images"])
    print("imageFootprint kolonları:", list(read_layer(sorted(zdir.glob("*.zip"))[0], "imageFootprintA").columns))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # Windows konsolunda Türkçe karakterler için
    main(Path(sys.argv[1]))
