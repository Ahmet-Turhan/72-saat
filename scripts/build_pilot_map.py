"""Fethiye pilot ekranı için harita verisi ve ÖRNEK yangın: web/public/pilot/ altına yazar.

- arazi.png: ESA WorldCover 2021 (orman, makilik, tarım, yerleşim ...) – Web Mercator, ~20 m
- harita.json: yerleşim yerleri (OSM; sınırı olanlar ayrıca çokgen), hastane/okul/itfaiye/su noktaları, eksik veri listesi
- ornek.json: Kayaköy yakınında örnek yangın (varsayılan rüzgâr); gerçek zamanlı hesap değildir

Nüfus: Meta HRSL (250 m hücreler), en yakın yerleşim adına toplanır; mahalle resmî nüfusu değildir.
Kullanım: python -I scripts/build_pilot_map.py
"""

from __future__ import annotations

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import rasterio
from PIL import Image
from rasterio.features import shapes
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject, transform_bounds
from scipy.spatial import cKDTree
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from saat72.fire.spread import arrival_time_hourly

BBOX = (28.90, 36.45, 29.30, 36.75)
CRS = "EPSG:32635"
OUT = ROOT / "web/public/pilot"
PBF = ROOT / "data/raw/osm/turkey-261219.osm.pbf"
CACHE = ROOT / "data/processed/pilot"
OSM_DATE, WC_DATE = "2026-12-19", "2021"
WC = "/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N36E027_Map.tif"
DEM = "/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif"
# WorldCover sınıfı → ekrandaki sınıf numarası (arazi.png palet dizini)
CLASSES = {10: 1, 20: 2, 30: 3, 40: 4, 50: 5, 60: 6, 80: 7, 90: 3, 95: 1}
FUEL = {10: 1.0, 20: 1.0, 30: 1.0, 40: 0.5, 90: 0.5}

# Örnek yangın: hepsi varsayım
IGNITION = (29.0765, 36.5735)
WIND_TO, WIND_KMH, HOURS = 112.0, 20.0, 24
R_FLAT, WIND_COEF = 120.0, 0.3
BAND = (0.6, 1.6)                 # hızlı ve yavaş durum: örnek bandın çarpanları
STEPS = [1, 3, 6, 12, 24]
NEARBY_M = 7000


def _layer(layer: str) -> gpd.GeoDataFrame:
    # ülke dosyasını taramak dakikalar sürer: bölge parçası bir kez kesilir
    f = CACHE / f"osm_{layer}.gpkg"
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        pyogrio.read_dataframe(PBF, layer=layer, bbox=(28.85, 36.42, 29.40, 36.88)).to_file(f)
    return pyogrio.read_dataframe(f, bbox=BBOX)


def read_osm() -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    with ThreadPoolExecutor(2) as ex:
        p, m = ex.map(_layer, ("points", "multipolygons"))
    return p, m


def landcover() -> np.ndarray:
    b = transform_bounds(4326, 3857, *BBOX)
    res = 25.0                                    # Mercator metre; bu enlemde ~20 m yer mesafesi
    w, h = round((b[2] - b[0]) / res), round((b[3] - b[1]) / res)
    out = np.zeros((h, w), np.uint8)
    with rasterio.open(WC) as src:
        reproject(rasterio.band(src, 1), out, dst_transform=from_bounds(*b, w, h), dst_crs=3857, resampling=Resampling.mode)
    lut = np.zeros(256, np.uint8)
    for k, v in CLASSES.items():
        lut[k] = v
    return lut[out]


def places(p: gpd.GeoDataFrame, m: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    a = p[p.place.isin(["town", "village", "suburb", "neighbourhood", "hamlet"]) & p.name.notna()][["name", "place", "geometry"]].copy()
    a["name"] = a.name.str.replace(r"\s+(Mah\.|Mahallesi)$", "", regex=True)
    a = a.drop_duplicates("name").reset_index(drop=True)
    poly = m[(m.admin_level == "8")].copy()
    poly["name"] = poly.name.str.replace(r"\s+Mahallesi$", "", regex=True)
    a["has_boundary"] = a.name.isin(poly.name)
    return a


def facilities(p: gpd.GeoDataFrame, m: gpd.GeoDataFrame) -> dict:
    tags = p.other_tags.fillna("")
    out = {}
    for key, kinds in (("hospital", ["hospital", "clinic"]), ("school", ["school"]), ("fire_station", ["fire_station"])):
        a = p[tags.str.contains("|".join(f'"amenity"=>"{k}"' for k in kinds))][["name", "geometry"]]
        b = m[m.amenity.isin(kinds)][["name", "geometry"]].copy()
        b["geometry"] = b.geometry.representative_point()
        out[key] = pd.concat([a, b])
    out["hydrant"] = p[tags.str.contains('"emergency"=>"fire_hydrant"')][["name", "geometry"]]
    out["water_tank"] = p[tags.str.contains("water_tank|storage_tank|water_tower")][["name", "geometry"]]
    pond = m[(m.natural == "water") | (m.landuse == "reservoir")][["name", "geometry"]].copy()
    pond = pond[pond.to_crs(CRS).area >= 2000]     # küçük süs havuzları hariç
    pond["geometry"] = pond.geometry.representative_point()
    out["pond"] = pond
    return {k: [[None if pd.isna(n) else n, round(g.x, 5), round(g.y, 5)] for n, g in zip(v["name"], v.geometry, strict=True)
                if BBOX[0] <= g.x <= BBOX[2] and BBOX[1] <= g.y <= BBOX[3]] for k, v in out.items()}


def utm_grid(res: float = 50.0) -> tuple[np.ndarray, np.ndarray, rasterio.Affine]:
    b = transform_bounds(4326, CRS, *BBOX)
    w, h = round((b[2] - b[0]) / res), round((b[3] - b[1]) / res)
    tr = from_bounds(b[0], b[1], b[0] + w * res, b[1] + h * res, w, h)
    lut = np.zeros(256, np.float32)
    for k, v in FUEL.items():
        lut[k] = v
    fuel, dem = np.zeros((h, w), np.float32), np.zeros((h, w), np.float32)
    with rasterio.open(WC) as src:
        win = src.window(*BBOX).round_offsets().round_lengths()
        reproject(lut[src.read(1, window=win)], fuel, src_transform=src.window_transform(win), src_crs=src.crs,
                  dst_transform=tr, dst_crs=CRS, resampling=Resampling.average)
    for lon in (28, 29):
        n = f"Copernicus_DSM_COG_10_N36_00_E{lon:03d}_00_DEM"
        t = np.full((h, w), np.nan, np.float32)
        with rasterio.open(DEM.format(n=n)) as src:
            reproject(rasterio.band(src, 1), t, dst_transform=tr, dst_crs=CRS, dst_nodata=np.nan, resampling=Resampling.average)
        dem = np.where(np.isnan(t), dem, t)
    return fuel, dem, tr


def contour(t: np.ndarray, hour: float, tr: rasterio.Affine) -> list:
    """Varış ≤ hour alanının dış sınırı (yumuşatılmış), en büyük parçalar, enlem/boylam."""
    g = [shape(s) for s, v in shapes((t <= hour).astype(np.uint8), transform=tr) if v == 1]
    g = gpd.GeoSeries(g, crs=CRS).buffer(60).union_all().buffer(-60).simplify(25)
    geoms = getattr(g, "geoms", [g])
    parts = gpd.GeoSeries([x for x in geoms if x.area > 5000 or len(geoms) == 1], crs=CRS).to_crs(4326)
    return [[[round(x, 5), round(y, 5)] for x, y in q.exterior.coords] for q in parts if q.geom_type == "Polygon"]


def example_fire(pl: gpd.GeoDataFrame) -> dict:
    fuel, dem, tr = utm_grid()
    ig = gpd.GeoSeries(gpd.points_from_xy([IGNITION[0]], [IGNITION[1]]), crs=4326).to_crs(CRS).iloc[0]
    c, r = (int(v) for v in ~tr * (ig.x, ig.y))
    src = np.zeros(fuel.shape, bool)
    src[r - 1:r + 2, c - 1:c + 2] = fuel[r - 1:r + 2, c - 1:c + 2] > 0
    if not src.any():
        raise ValueError("example ignition is not burnable")
    run = lambda k, n: arrival_time_hourly(fuel, 50.0, src, R_FLAT * k, np.full(n, WIND_TO), np.full(n, WIND_KMH), WIND_COEF, dem)
    mid, fast, slow = run(1.0, HOURS), run(BAND[1], HOURS), run(BAND[0], HOURS)
    # nüfus hücreleri → en yakın yerleşim adı; varış = o yerleşimin nüfuslu hücrelerine en erken ulaşma
    fire = json.loads((ROOT / "data/panel/Oludeniz/fire.json").read_text(encoding="utf-8"))
    o = fire["origin"]
    cells = pd.DataFrame([{"x": o[0] + q["c"][0] / 1e6, "y": o[1] + q["c"][1] / 1e6, "pop": q["population"] or 0,
                           "bld": q["n_buildings"] or 0} for q in fire["cells"]])
    cells = cells[(cells["pop"] > 0) | (cells.bld > 0)]
    xy = gpd.GeoSeries(gpd.points_from_xy(cells.x, cells.y), crs=4326).to_crs(CRS)
    named = pl[pl.place != "town"].to_crs(CRS)
    dist, near = cKDTree(np.c_[named.geometry.x, named.geometry.y]).query(np.c_[xy.x, xy.y])
    cells["place"] = np.where(dist <= 2500, named.name.to_numpy()[near], None)
    cc, rr = ~tr * (xy.x.to_numpy(), xy.y.to_numpy())
    rr, cc = rr.astype(int), cc.astype(int)
    ok = (rr > 2) & (cc > 2) & (rr < fuel.shape[0] - 3) & (cc < fuel.shape[1] - 3)
    cells, rr, cc = cells[ok].copy(), rr[ok], cc[ok]
    # yerleşim hücresi yanmaz sınıfta olabilir: çevresindeki 250 m'lik alanda en erken varış
    for k, t in (("mid", mid), ("fast", fast), ("slow", slow)):
        cells[k] = [t[a - 2:a + 3, b - 2:b + 3].min() for a, b in zip(rr, cc, strict=True)]
    rows = []
    for name, g in cells.dropna(subset="place").groupby("place"):
        q = named[named.name == name].geometry.iloc[0]
        # hesapta ulaşılmayan yakın yerler de yazılır (first = null): mesafe gösterimi hesaba bağlı değildir
        if g["pop"].sum() < 20 or not (np.isfinite(g.fast.min()) or q.distance(ig) <= NEARBY_M):
            continue
        num = lambda v: round(float(v), 1) if np.isfinite(v) else None
        rows.append({"name": name, "population": round(float(g["pop"].sum())), "buildings": int(g.bld.sum()),
                     "first": num(g.fast.min()), "mid": num(g.mid.min()), "late": num(g.slow.min()),
                     "distance_km": round(float(q.distance(ig)) / 1000, 1),
                     "bearing": round(float(np.degrees(np.arctan2(q.x - ig.x, q.y - ig.y))) % 360)})
    rows.sort(key=lambda v: (v["first"] is None, v["first"] or 0, v["distance_km"]))
    ha = lambda t, h: round(float((t <= h).sum()) * 0.25)
    return {"ignition": list(IGNITION), "wind": {"to_deg": WIND_TO, "kmh": WIND_KMH},
            "steps": [{"h": h, "mid": contour(mid, h, tr), "outer": contour(fast, h, tr), "ha": [ha(slow, h), ha(fast, h)]}
                      for h in STEPS], "places": rows}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(2) as ex:
        f_osm, f_lc = ex.submit(read_osm), ex.submit(landcover)
        (p, m), lc = f_osm.result(), f_lc.result()
    Image.fromarray(lc, "L").save(OUT / "arazi.png", optimize=True)
    pl = places(p, m)
    bnd = m[m.admin_level == "8"].copy()
    bnd["geometry"] = bnd.to_crs(CRS).simplify(15).to_crs(4326)
    polys = [{"name": n, "rings": [[[round(x, 5), round(y, 5)] for x, y in q.exterior.coords] for q in getattr(g, "geoms", [g])]}
             for n, g in zip(bnd.name, bnd.geometry, strict=True)]
    data = {"bbox": BBOX, "osm_date": OSM_DATE, "landcover_date": WC_DATE, "facilities": facilities(p, m), "boundaries": polys,
            "places": [[n, k, round(g.x, 5), round(g.y, 5), bool(b)] for n, k, g, b in
                       zip(pl.name, pl.place, pl.geometry, pl.has_boundary, strict=True)]}
    (OUT / "harita.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    fire = example_fire(pl)
    (OUT / "ornek.json").write_text(json.dumps(fire, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print({k: len(v) for k, v in data["facilities"].items()}, len(data["places"]), "yer", len(polys), "sınır")
    for r in fire["places"]:
        print(r)
    print([(s["h"], s["ha"], len(s["mid"])) for s in fire["steps"]], {f.name: f.stat().st_size // 1024 for f in OUT.iterdir()})


if __name__ == "__main__":
    main()
