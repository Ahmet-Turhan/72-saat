"""Haritanın ek katmanları: eczane, akaryakıt, polis ve jandarma, liman ve iskele, market, kamp yeri, köprü ve nüfus yoğunluğu.

Kaynak OpenStreetMap (build_pilot_map.py ve build_roads.py'nin kestiği parçalar) ve Meta HRSL nüfus noktaları.
Az kaydı olan türler alınmaz: helikopter pisti ilde 1, hidrant Fethiye'de 1 kayıt; harita "yok" sanılır.
Çıktı: web/public/pilot/yerler.json, web/public/pilot/nufus.png. Kullanım: python scripts/build_layers.py
"""

from __future__ import annotations

import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
from PIL import Image
from pyproj import Transformer
from scipy.spatial import cKDTree
from shapely.geometry import Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
CACHE, OUT, CRS = ROOT / "data/processed/pilot", ROOT / "web/public/pilot", "EPSG:32635"
BOX = (27.070312, 36.244273, 29.882812, 37.71859)            # öbür katman resimleriyle aynı çerçeve
WIDTH = 1024                                                  # hücre yaklaşık 245 m
LEVELS = [(100, (246, 193, 220)), (500, (229, 127, 181)), (2000, (184, 56, 127)), (5000, (109, 15, 74))]   # km² başına kişi
ROADS = ["trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "trunk_link", "primary_link", "secondary_link"]


def _tag(tags: pd.Series, key: str) -> pd.Series:
    return tags.fillna("").str.extract(f'"{key}"=>"([^"]*)"')[0]


def _thin(g: gpd.GeoDataFrame, metres: float) -> gpd.GeoDataFrame:
    """Aynı yerin yinelenen kayıtları: önce adı olan kalır."""
    g = g.assign(_n=g["name"].isna()).sort_values("_n", kind="stable")
    xy = np.c_[g.geometry.x, g.geometry.y]
    keep = np.ones(len(g), bool)
    for i, near in enumerate(cKDTree(xy).query_ball_point(xy, metres)):
        if keep[i]:
            keep[[j for j in near if j > i]] = False
    return g[keep]


def places(area) -> dict[str, list]:
    p, m = (pyogrio.read_dataframe(CACHE / f"mugla_{n}.gpkg").to_crs(CRS) for n in ("points", "multipolygons"))
    m["geometry"] = m.representative_point()
    p["amenity"] = _tag(p.other_tags, "amenity")
    both = pd.concat([d.assign(shop=d["shop"] if "shop" in d else _tag(d.other_tags, "shop"), leisure=d["leisure"] if "leisure" in d else _tag(d.other_tags, "leisure"),
                               tourism=d["tourism"] if "tourism" in d else _tag(d.other_tags, "tourism"))[["name", "amenity", "shop", "leisure", "tourism", "geometry"]] for d in (p, m)])
    lines = pyogrio.read_dataframe(CACHE / "mugla_lines.gpkg", columns=["name", "highway", "man_made", "other_tags"]).to_crs(CRS)
    pier = lines[lines.man_made == "pier"].copy()
    bridge = lines[lines.highway.isin(ROADS) & lines.other_tags.fillna("").str.contains('"bridge"=>"(?!no)')].copy()
    ref = _tag(bridge.other_tags, "ref")
    bridge["name"] = [" ".join(x for x in (a, b) if isinstance(x, str)) or None for a, b in zip(ref, bridge["name"], strict=True)]
    for g in (pier, bridge):
        g["geometry"] = g.interpolate(0.5, normalized=True)
    kinds = {
        "pharmacy": (both[both.amenity == "pharmacy"], 30), "fuel": (both[both.amenity == "fuel"], 60), "police": (both[both.amenity == "police"], 60),
        "harbour": (pd.concat([both[(both.amenity == "ferry_terminal") | (both.leisure == "marina")], pier]), 200),
        "market": (both[both.shop == "supermarket"], 30), "camp": (both[both.tourism == "camp_site"], 60), "bridge": (bridge, 80)}
    out = {}
    for k, (g, metres) in kinds.items():
        g = gpd.GeoDataFrame(g[["name", "geometry"]], crs=CRS)
        g = _thin(g[g.within(area.buffer(1500) if k == "harbour" else area)], metres).to_crs(4326)
        out[k] = [[None if pd.isna(n) else n, round(q.x, 5), round(q.y, 5)] for n, q in zip(g["name"], g.geometry, strict=True)]
    return out


def density() -> Image.Image:
    z = np.load(CACHE / "hrsl_points.npz")
    lon, lat = Transformer.from_crs(CRS, 4326, always_xy=True).transform(*z["xy"].T)
    y = lambda v: np.log(np.tan(np.pi / 4 + np.radians(v) / 2))     # harita Mercator: satırlar enlemle doğrusal değil
    height = round(WIDTH * (y(BOX[3]) - y(BOX[1])) / np.radians(BOX[2] - BOX[0]))
    c, r = ((lon - BOX[0]) / (BOX[2] - BOX[0]) * WIDTH).astype(int), ((y(BOX[3]) - y(lat)) / (y(BOX[3]) - y(BOX[1])) * height).astype(int)
    ok = (c >= 0) & (c < WIDTH) & (r >= 0) & (r < height)
    n = np.zeros((height, WIDTH))
    np.add.at(n, (r[ok], c[ok]), z["n"][ok])
    side = (BOX[2] - BOX[0]) / WIDTH * 111.32 * np.cos(np.radians(37.0))
    img = Image.fromarray(np.digitize(n / side**2, [a for a, _ in LEVELS]).astype(np.uint8), "P")
    img.putpalette([0, 0, 0, *(v for _, rgb in LEVELS for v in rgb)])
    return img


def main() -> None:
    info = json.loads((OUT / "harita.json").read_text(encoding="utf-8"))
    rings = [Polygon(r).buffer(0) for d in info["districts"] for r in d["rings"]]
    area = gpd.GeoSeries([unary_union(rings)], crs=4326).to_crs(CRS).iloc[0]
    out = places(area)
    (OUT / "yerler.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    density().save(OUT / "nufus.png", optimize=True, transparency=0)
    fethiye = gpd.GeoSeries([unary_union([Polygon(r).buffer(0) for d in info["districts"] if d["name"] == "Fethiye" for r in d["rings"]])], crs=4326).iloc[0]
    print({k: (len(v), int(gpd.GeoSeries(gpd.points_from_xy([x[1] for x in v], [x[2] for x in v])).within(fethiye).sum())) for k, v in out.items()})
    print([(f, (OUT / f).stat().st_size // 1024) for f in ("yerler.json", "nufus.png")], "KB")


if __name__ == "__main__":
    main()
