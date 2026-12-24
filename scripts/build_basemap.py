"""Pilot ekranın internetsiz altlık haritası: data/panel/altlik.db (SQLite) ve web/public/pilot/yazi (yazı tipi).

- vector: yol, akarsu, su, koy adı karoları (Mapbox Vector Tile, z6-13), yereldeki OSM ülke dosyasından
- dem: yükseklik karoları (Terrarium kodlu WebP, 0,5 m adım, z6-12), arazi gölgesi için
Kullanım: python -I scripts/build_basemap.py [--only vector|dem|yazi]
"""

from __future__ import annotations

import argparse
import gzip
import io
import sqlite3
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import rasterio
from affine import Affine
from PIL import Image
from rasterio.features import shapes, sieve
from rasterio.windows import from_bounds as window_from_bounds
from shapely import (
    STRtree,
    box,
    get_coordinates,
    line_merge,
    points,
    polygonize,
    unary_union,
)
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).parent))
from build_pilot_map import BBOX, CACHE, OSM_DATE, PBF, WC, _layer, _tile_xy

OUT = ROOT / "data/panel/altlik.db"
FONTS = ROOT / "web/public/pilot/yazi"
DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{}/{}/{}.png"
GLYPHS = "https://tiles.openfreemap.org/fonts/{}/{}.pbf"      # Noto Sans (SIL OFL 1.1)
MAX_Z = 13                                                     # yakında büyütülür; 4096'lık karoda ~1 m ayrıntı
CLASS = {**dict.fromkeys(["motorway", "trunk", "primary", "secondary"], "main"), **dict.fromkeys(["tertiary", "unclassified"], "minor"),
         **dict.fromkeys(["residential", "living_street", "service", "road", "pedestrian"], "street"), "track": "track"}
LINES = "highway IS NOT NULL OR waterway IS NOT NULL OR other_tags LIKE '%coastline%' OR other_tags LIKE '%\"natural\"%'"


def tag(s: pd.Series, key: str) -> pd.Series:
    return s.str.extract(rf'"{key}"=>"([^"]*)"')[0]


def cut(name: str, layer: str, where: str) -> gpd.GeoDataFrame:
    f = CACHE / f"mugla_{name}.gpkg"                           # ülke dosyasını taramak ~2 dk: parça bir kez kesilir
    if not f.exists():
        pyogrio.read_dataframe(PBF, layer=layer, bbox=BBOX, where=where).to_file(f)
    return pyogrio.read_dataframe(f)


def sea(coast: gpd.GeoSeries, islands: gpd.GeoSeries):
    """Kıyı çizgisinden deniz alanı: OSM'de kıyının solu kara, sağı denizdir. Kapalı çizgiler adadır, düşülür."""
    frame = box(*BBOX)
    parts = polygonize([unary_union([*coast.intersection(frame), frame.exterior])]).geoms
    votes = np.zeros((len(parts), 2))
    c, line = get_coordinates(coast.to_numpy(), return_index=True)
    a, b = (k[line[:-1] == line[1:]] for k in (c[:-1], c[1:]))
    d = np.hypot(*(b - a).T)
    a, b, d = a[d > 0], b[d > 0], d[d > 0]
    n = np.c_[b[:, 1] - a[:, 1], a[:, 0] - b[:, 0]] / d[:, None] * 1e-6
    for side, sign in ((0, 1), (1, -1)):                       # 0: sağ (deniz), 1: sol (kara)
        part, seg = STRtree(points((a + b) / 2 + sign * n)).query(parts, predicate="contains")
        np.add.at(votes[:, side], part, d[seg])
    mixed = (np.minimum(*votes.T) > 0.05 * votes.sum(1)) & (votes.sum(1) > 0)
    print("deniz parçası", int((votes[:, 0] > votes[:, 1]).sum()), "| kara", int((votes[:, 1] > votes[:, 0]).sum()),
          "| kararsız", int(mixed.sum()), "| kıyısız", int((votes.sum(1) == 0).sum()))
    return unary_union([p for p, v in zip(parts, votes, strict=True) if v[0] > v[1]]).difference(unary_union(islands.to_numpy()))


def foreign_islands(water) -> list:
    """Türkiye dosyasında olmayan adalar (Kos, Sömbeki, Rodos): denizin tamamen içinde kalan WorldCover kara parçaları."""
    with rasterio.open(WC, OVERVIEW_LEVEL=0) as src:           # yalnız başlık okunur; pikseller build_pilot_map çıktısından
        win = window_from_bounds(*BBOX, src.transform).round_offsets().round_lengths()
        tr = src.window_transform(win) * Affine.scale(2)
    land = sieve((~np.isin(np.load(CACHE / "landcover_20m.npy", mmap_mode="r")[::2, ::2], (0, 7))).astype(np.uint8), 40)
    parts = [shape(g) for g, _ in shapes(land, mask=land == 1, transform=tr)]
    big = [parts[k].simplify(3e-4) for k in STRtree(parts).query(water, predicate="contains") if parts[k].area > 5e-6]   # ~0,05 km² altı atlanır
    print("eklenen yabancı ada", len(big))
    return big


def layers() -> list[tuple[str, int, gpd.GeoDataFrame]]:
    ln, shore = cut("lines", "lines", LINES), cut("shore", "multipolygons", "natural IN ('coastline', 'bay', 'strait')")
    poly, pts = _layer("multipolygons"), _layer("points")
    tags = ln.other_tags.fillna("")
    r = ln.assign(cls=ln.highway.str.removesuffix("_link").map(CLASS), ref=tag(tags, "ref"), tunnel=tag(tags, "tunnel"))
    r = r[r.cls.notna() & (r.tunnel.isna() | (r.tunnel == "no"))]
    road = lambda c: r[r.cls == c][["name", "ref", "geometry"]]
    # aynı yolun parçaları birleşir: yol numarası uzun çizgide okunur
    m = road("main").fillna("").groupby(["name", "ref"]).geometry.agg(lambda g: line_merge(unary_union(list(g)))).reset_index()
    main = gpd.GeoDataFrame(m, crs=ln.crs).explode(ignore_index=True).replace({"name": {"": None}, "ref": {"": None}})
    rivers = ln[ln.waterway.isin(["river", "canal"])][["name", "geometry"]]
    lakes = poly[(poly.natural == "water") | (poly.landuse == "reservoir")]
    salt = sea(ln[tag(tags, "natural") == "coastline"].geometry, shore[shore.natural == "coastline"].geometry)
    salt = salt.difference(unary_union(foreign_islands(salt)))
    water = gpd.GeoDataFrame({"kind": "sea"}, index=[0], geometry=[salt], crs=ln.crs)
    water = pd.concat([water, lakes.assign(kind="lake")[["kind", "geometry"]]]).explode(ignore_index=True)
    pt = pts[tag(pts.other_tags.fillna(""), "natural").isin(["bay", "strait"]) & pts.name.notna()]
    area = shore[(shore.natural != "coastline") & shore.name.notna()]
    pt = pd.concat([pt, area.set_geometry(area.representative_point())])
    return [("main", 6, main), ("minor", 9, road("minor")), ("street", 11, road("street")), ("track", 11, road("track")), ("river", 9, rivers),
            ("stream", 12, ln[ln.waterway == "stream"][["geometry"]].assign(k=1)), ("water", 6, water), ("bay", 10, pt[["name", "geometry"]])]


def vector(db: sqlite3.Connection) -> None:
    """GDAL dosya başına bir katman yazar; karolar protobuf olduğu için katmanlar uç uca eklenerek birleşir."""
    tiles: dict[tuple, bytes] = {}
    with tempfile.TemporaryDirectory() as tmp:
        for name, zmin, g in layers():
            f = Path(tmp) / f"{name}.mbtiles"
            pyogrio.write_dataframe(g.to_crs(3857), f, driver="MVT", layer=name, encoding="utf-8", dataset_options={
                "FORMAT": "MBTILES", "MINZOOM": zmin, "MAXZOOM": MAX_Z, "MAX_SIZE": 5_000_000, "MAX_FEATURES": 1_000_000})
            c = sqlite3.connect(f)
            size = 0
            for z, x, y, d in c.execute("SELECT zoom_level, tile_column, tile_row, tile_data FROM tiles"):
                d = gzip.decompress(d) if d[:2] == b"\x1f\x8b" else d
                key = (z, x, 2 ** z - 1 - y)                   # MBTiles satırları güneyden sayar
                tiles[key], size = tiles.get(key, b"") + d, size + len(d)
            c.close()
            print(f"{name}: {len(g)} öğe, {size / 1e6:.1f} MB (sıkışmamış)", flush=True)
    db.executemany("INSERT INTO tile VALUES ('vector',?,?,?,?)", [(*k, gzip.compress(d, 9, mtime=0)) for k, d in tiles.items()])


def fetch(url: str) -> bytes:
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "offline-map-build"}), timeout=30) as r:
                return r.read()
        except OSError:
            if i == 3:
                raise
            time.sleep(2 ** i)
    raise AssertionError


def dem_tile(job: tuple[int, int, int]) -> tuple:
    a = np.array(Image.open(io.BytesIO(fetch(DEM.format(*job)))).convert("RGB"))
    a[..., 2] &= 128                                           # 0,5 m adım: dosya üçte bire iner
    f = io.BytesIO()
    Image.fromarray(a).save(f, "WEBP", lossless=True, quality=90, method=5)
    return (*job, f.getvalue())


def dem(db: sqlite3.Connection) -> None:
    jobs = []
    for z in range(6, 13):
        (x0, y0), (x1, y1) = _tile_xy(z, BBOX[0], BBOX[3]), _tile_xy(z, BBOX[2], BBOX[1])
        jobs += [(z, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    with ThreadPoolExecutor(8) as ex:
        db.executemany("INSERT INTO tile VALUES ('dem',?,?,?,?)", ex.map(dem_tile, jobs))


def fonts() -> None:
    for face in ("Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic"):
        (FONTS / face).mkdir(parents=True, exist_ok=True)
        for r in ("0-255", "256-511", "8192-8447"):            # Latin, Türkçe harfler, noktalama
            (FONTS / face / f"{r}.pbf").write_bytes(fetch(GLYPHS.format(urllib.parse.quote(face), r)))


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", choices=["vector", "dem", "yazi"])
    only = ap.parse_args().only
    if only in (None, "yazi"):
        fonts()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(OUT)
    db.execute("CREATE TABLE IF NOT EXISTS tile (layer TEXT, z INT, x INT, y INT, data BLOB, PRIMARY KEY (layer, z, x, y)) WITHOUT ROWID")
    db.execute("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)")
    db.executemany("INSERT OR REPLACE INTO meta VALUES (?,?)", [("osm_date", OSM_DATE), ("bbox", ",".join(map(str, BBOX)))])
    db.commit()
    for name, fn in (("vector", vector), ("dem", dem)):
        if only in (None, name):
            with db:                                           # yarıda kalırsa eski karolar durur
                db.execute("DELETE FROM tile WHERE layer = ?", (name,))
                fn(db)
    db.execute("VACUUM")
    print("katman, karo, MB, en büyük KB")
    for row in db.execute("SELECT layer, count(*), round(sum(length(data)) / 1e6, 1), max(length(data)) / 1024 FROM tile GROUP BY layer"):
        print(*row)
    db.close()
    print(OUT, round(OUT.stat().st_size / 1e6, 1), "MB")


if __name__ == "__main__":
    main()
