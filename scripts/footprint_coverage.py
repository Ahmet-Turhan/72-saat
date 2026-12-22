"""Bina ayak izi kaynaklarının EMS hasar noktalarını ne kadar kapsadığını ölçer.

Soru: güncel OSM / Microsoft ayak izleri, depremde yıkılmış binaları da içeriyor mu?
Her EMS bina noktası (en güncel ürün, D-006) bir ayak izinin içinde (2 m tampon) mi diye bakılır;
oran hasar sınıfına göre raporlanır. Çıktı: reports/footprint_coverage.csv
Kaynak: Geofabrik Türkiye PBF (data/raw/osm) + Microsoft Global Buildings.
Kullanım: uv run python -I scripts/footprint_coverage.py [osm_current] [microsoft]
"""

from __future__ import annotations

import gzip
import io
import json
import math
import re
import sys
from pathlib import Path
from zipfile import ZipFile

import geopandas as gpd
import pandas as pd
import pyogrio
import requests
from shapely.geometry import box, shape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from saat72.regions import areas

RAW = ROOT / "data" / "raw"
# EMS etiketli bölgeler: AOI → bölge adı (configs/regions.toml)
REGIONS = {a.ems_aoi: name for name, a in areas().items() if a.ems_aoi}
MS_INDEX = "https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv"
BUFFER_M = 2.0
NEAR_M = 10.0


def ems_points(aoi: str) -> gpd.GeoDataFrame:
    g = ems_buildings(aoi)
    g["geometry"] = g.geometry.representative_point()
    return g


def ems_layer(aoi: str, layer: str) -> gpd.GeoDataFrame:
    """AOI'nin en güncel EMS ürününden (D-006) bir katman, ör. builtUp[AP], transportationL."""
    inv = gpd.read_file(RAW / "ems/aoi_inventory.geojson")
    inv = inv[inv.aoi == aoi]
    rank = inv["product"].map(lambda p: 0 if p == "PRODUCT" else int(p[-2:]))
    z = RAW / "ems/zips" / inv.loc[rank.idxmax(), "file"]
    parts = [gpd.read_file(f"zip://{z.as_posix()}!{n}") for n in ZipFile(z).namelist()
             if re.search(rf"_{layer}_r\d+_v\d+\.shp$", n)]
    return pd.concat(parts, ignore_index=True).to_crs(4326) if parts else gpd.GeoDataFrame(geometry=[], crs=4326)


def ems_buildings(aoi: str) -> gpd.GeoDataFrame:
    """EMS bina poligonları/noktaları (AOI'nin en güncel ürünü, D-006) ve hasar derecesi."""
    return ems_layer(aoi, "builtUp[AP]")[["damage_gra", "geometry"]]


def quadkey(lon: float, lat: float, z: int = 9) -> str:
    # Bing Maps quadkey (Microsoft verisi 9. seviye karolara bölünmüş)
    n = 2**z
    x = int((lon + 180) / 360 * n)
    s = math.sin(math.radians(lat))
    y = int((0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n)
    return "".join(str(((x >> i) & 1) + 2 * ((y >> i) & 1)) for i in range(z - 1, -1, -1))


def ms_buildings(bounds: tuple, index: pd.DataFrame) -> gpd.GeoDataFrame:
    minx, miny, maxx, maxy = bounds
    qks = {quadkey(x, y) for x in (minx, maxx) for y in (miny, maxy)}
    rows = index[(index.Location == "Turkey") & index.QuadKey.astype(str).str.zfill(9).isin(qks)]
    cache = RAW / "msbuildings"
    cache.mkdir(parents=True, exist_ok=True)
    geoms = []
    for url in rows.Url:
        f = cache / url.split("/")[-1]
        for attempt in range(5):  # yavaş/kesik bağlantıda yeniden dene; dosya ancak tamamı inince yazılır
            if f.exists():
                break
            try:
                f.write_bytes(requests.get(url, timeout=300).content)
            except requests.RequestException:
                if attempt == 4:
                    raise
        with gzip.open(f, "rt") as fh:
            for line in fh:
                geoms.append(shape(json.loads(line)["geometry"]))
    g = gpd.GeoDataFrame(geometry=geoms, crs=4326)
    return g[g.intersects(box(*bounds))]


def osm_buildings() -> gpd.GeoDataFrame:
    # Geofabrik Türkiye PBF'inden dört bölgeyi kapsayan alandaki binalar (bir kez okunur, önbelleğe alınır)
    out = ROOT / "data/processed/osm_buildings_current.parquet"
    if out.exists():
        return gpd.read_parquet(out)
    pbf = max((RAW / "osm").glob("turkey-*.osm.pbf"))
    g = pyogrio.read_dataframe(pbf, layer="multipolygons", bbox=(35.9, 36.0, 37.2, 37.7),
                               columns=["osm_id", "osm_way_id", "building"], where="building IS NOT NULL")
    g.to_parquet(out)
    return g


def coverage(pts: gpd.GeoDataFrame, fp: gpd.GeoDataFrame, crs) -> pd.DataFrame:
    """EMS sınıfı başına: 2 m tamponlu ayak izi içinde olma oranı ve 10 m içinde ayak izi olma oranı."""
    p, f = pts.to_crs(crs).reset_index(drop=True), fp.to_crs(crs)[["geometry"]]
    fb = f.copy()
    fb["geometry"] = f.buffer(BUFFER_M)
    hit = gpd.sjoin(p, fb, how="left", predicate="within")
    inside = ~hit.groupby(level=0)["index_right"].first().isna()
    near = gpd.sjoin_nearest(p, f, how="left", max_distance=NEAR_M)
    within10 = ~near.groupby(level=0)["index_right"].first().isna()
    return pd.DataFrame({"covered": inside, "within_10m": within10}).groupby(p.damage_gra).mean()


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    sources = sys.argv[1:] or ["osm_current", "microsoft"]
    index = pd.read_csv(io.StringIO(requests.get(MS_INDEX, timeout=300).text))
    osm_all = osm_buildings() if "osm_current" in sources else None
    rows = []
    for aoi, name in REGIONS.items():
        pts = ems_points(aoi)
        crs = pts.estimate_utm_crs()
        b = tuple(pts.total_bounds)
        fps = {}
        if osm_all is not None:
            fps["osm_current"] = osm_all[osm_all.intersects(box(*b))]
        if "microsoft" in sources:
            fps["microsoft"] = ms_buildings(b, index)
        for src, fp in fps.items():
            cov = coverage(pts, fp, crs)
            for cls, v in cov.iterrows():
                rows.append({"region": name, "source": src, "ems_class": cls,
                             "n_ems": int((pts.damage_gra == cls).sum()), "covered": round(float(v.covered), 3),
                             "within_10m": round(float(v.within_10m), 3), "n_footprints": len(fp)})
        print(name, "tamam", flush=True)
    df = pd.DataFrame(rows)
    csv = ROOT / "reports/footprint_coverage.csv"
    if csv.exists():  # önceki kaynakların sonuçlarını koru
        old = pd.read_csv(csv)
        df = pd.concat([old[~old.source.isin(df.source.unique())], df], ignore_index=True)
    df.to_csv(csv, index=False)
    print(df.pivot_table(index=["region", "ems_class", "n_ems"], columns="source", values=["covered", "within_10m"]).to_string())


if __name__ == "__main__":
    main()
