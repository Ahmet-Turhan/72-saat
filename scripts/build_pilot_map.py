"""Muğla pilot ekranının harita verisi.

- web/public/pilot/harita.json: il ve ilçe sınırı, yerleşimler (yaklaşık nüfusuyla), mahalle sınırları, tesisler
- web/public/pilot/arazi/{z}/{x}/{y}.png: ESA WorldCover 2021 sınıf karoları (piksel = sınıf no; renk ekranda verilir)

Nüfus: Meta HRSL (30 m) pikselleri en yakın yerleşim adına toplanır; mahallenin resmî nüfusu değildir, turisti içermez.
Kullanım: python -I scripts/build_pilot_map.py [--only harita|arazi]
"""

from __future__ import annotations

import argparse
import json
import sys
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import rasterio
from PIL import Image
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject
from rasterio.windows import from_bounds as window_from_bounds
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
BBOX = (27.15, 36.25, 29.85, 37.65)
CRS = "EPSG:32635"
OUT = ROOT / "web/public/pilot"
PBF = ROOT / "data/raw/osm/turkey-261219.osm.pbf"
CACHE = ROOT / "data/processed/pilot"
OSM_DATE, WC_DATE = "2026-12-19", "2021"
WC = "/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N36E027_Map.tif"
HRSL = "/vsicurl/https://dataforgood-fb-data.s3.amazonaws.com/hrsl-cogs/hrsl_general/v1.5/cog_globallat_30_lon_20_general-v1.5.2.tif"
# WorldCover sınıfı → karodaki sınıf numarası (web/src/pilot/style.ts LAND sırası)
CLASSES = {10: 1, 20: 2, 30: 3, 40: 4, 50: 5, 60: 6, 80: 7, 90: 3, 95: 1}
ZOOMS = range(8, 13)               # z12 ≈ 30 m; daha yakında karo büyütülür
BUFFER_M = 5000                    # il sınırının hemen dışındaki yerleşimler de gösterilir
PLACES = ["city", "town", "village", "suburb", "quarter", "neighbourhood", "hamlet"]
WHERE = "boundary = 'administrative' OR natural = 'water' OR landuse = 'reservoir' OR amenity IS NOT NULL"


def _layer(layer: str) -> gpd.GeoDataFrame:
    f = CACHE / f"mugla_{layer}.gpkg"             # ülke dosyasını taramak ~3 dk: parça bir kez kesilir
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        pyogrio.read_dataframe(PBF, layer=layer, bbox=BBOX, where=WHERE if layer == "multipolygons" else None).to_file(f)
    return pyogrio.read_dataframe(f)


def population_points() -> tuple[np.ndarray, np.ndarray]:
    """Nüfuslu HRSL pikselleri: UTM koordinat ve kişi sayısı."""
    with rasterio.open(HRSL) as src:
        win = window_from_bounds(*BBOX, src.transform).round_offsets().round_lengths()
        a, tr = src.read(1, window=win), src.window_transform(win)
    r, c = np.nonzero(np.nan_to_num(a) > 0)
    x, y = rasterio.transform.xy(tr, r, c)
    pts = gpd.GeoSeries(gpd.points_from_xy(x, y), crs=4326).to_crs(CRS)
    return np.c_[pts.x, pts.y], a[r, c]


def assign_population(xy: np.ndarray, kinds: np.ndarray, pts: np.ndarray, pop: np.ndarray, max_m: float = 2500) -> np.ndarray:
    """Pikselleri en yakın yerleşime toplar. Mahalleleri haritada olan şehir ve ilçe merkezi adı ayrıca pay almaz."""
    big, small = np.isin(kinds, ["city", "town"]), np.isin(kinds, ["suburb", "quarter", "neighbourhood"])
    use = ~big
    if big.any() and small.any():
        use |= big & (cKDTree(xy[small]).query(xy)[0] > 2000)
    else:
        use |= big
    idx = np.flatnonzero(use)
    d, near = cKDTree(xy[idx]).query(pts)
    ok = d <= max_m
    return np.bincount(idx[near[ok]], weights=pop[ok], minlength=len(xy))


def drop_near_duplicates(a: gpd.GeoDataFrame, within_m: float = 3000) -> gpd.GeoDataFrame:
    """Aynı ad 3 km içinde iki kez geçerse biri kalır; uzaktaki adaş yerleşimler korunur."""
    a = a.assign(rank=a.place.map({k: i for i, k in enumerate(PLACES)})).sort_values("rank", kind="stable").reset_index(drop=True)
    xy, keep, seen = np.c_[a.geometry.x, a.geometry.y], [], {}
    for i, n in enumerate(a["name"]):
        if all(np.hypot(*(xy[i] - xy[j])) > within_m for j in seen.get(n, [])):
            keep.append(i)
            seen.setdefault(n, []).append(i)
    return a.iloc[keep].drop(columns="rank").reset_index(drop=True)


def rings(g, tol: float) -> list:
    g = gpd.GeoSeries([g], crs=CRS).simplify(tol).to_crs(4326).iloc[0]
    return [[[round(x, 5), round(y, 5)] for x, y in q.exterior.coords] for q in getattr(g, "geoms", [g])]


def facilities(p: gpd.GeoDataFrame, m: gpd.GeoDataFrame, area) -> dict:
    tags, out = p.other_tags.fillna(""), {}
    for key, kinds in (("hospital", ["hospital", "clinic"]), ("school", ["school"]), ("fire_station", ["fire_station"])):
        a = p[tags.str.contains("|".join(f'"amenity"=>"{k}"' for k in kinds))][["name", "geometry"]]
        b = m[m.amenity.isin(kinds)][["name", "geometry"]].copy()
        b["geometry"] = b.representative_point()
        out[key] = pd.concat([a, b])
    out["hydrant"] = p[tags.str.contains('"emergency"=>"fire_hydrant"')][["name", "geometry"]]
    out["water_tank"] = p[tags.str.contains("water_tank|storage_tank|water_tower")][["name", "geometry"]]
    pond = m[((m.natural == "water") | (m.landuse == "reservoir")) & (m.area >= 2000)][["name", "geometry"]].copy()
    pond["geometry"] = pond.representative_point()     # 2000 m² altı süs havuzu sayılır
    out["pond"] = pond
    res = {}
    for k, v in out.items():
        g = gpd.GeoDataFrame(v, crs=CRS)
        g = g[g.within(area)].to_crs(4326)
        res[k] = [[None if pd.isna(n) else n, round(q.x, 5), round(q.y, 5)] for n, q in zip(g["name"], g.geometry, strict=True)]
    return res


def build_info() -> None:
    with ThreadPoolExecutor(3) as ex:
        fp, fm, fn = ex.submit(_layer, "points"), ex.submit(_layer, "multipolygons"), ex.submit(population_points)
        p, m, (pts, pop) = fp.result().to_crs(CRS), fm.result().to_crs(CRS), fn.result()
    m["geometry"] = m.make_valid()
    prov = m[(m.admin_level == "4") & (m.name == "Muğla")].geometry.iloc[0]
    near = prov.buffer(BUFFER_M)
    dist = m[(m.admin_level == "6") & m.representative_point().within(prov) & (m.name != "Kara Ada")][["name", "geometry"]]
    hood = m[(m.admin_level == "8") & m.representative_point().within(prov)][["name", "geometry"]].copy()

    pl = p[p.place.isin(PLACES) & p.name.notna() & p.within(near)][["name", "place", "geometry"]].copy()
    pl["name"] = pl.name.str.replace(r"\s+(Mah\.|Mahallesi)$", "", regex=True)
    pl = drop_near_duplicates(pl)
    pl["district"] = gpd.sjoin(pl[["geometry"]], dist, how="left", predicate="within").groupby(level=0)["name"].first()
    pl["pop"] = assign_population(np.c_[pl.geometry.x, pl.geometry.y], pl.place.to_numpy(), pts, pop)
    ll = pl.to_crs(4326).geometry
    places = [[n, k, round(g.x, 5), round(g.y, 5), None if pd.isna(d) else d, round(q) if q >= 20 else None]
              for n, k, g, d, q in zip(pl["name"], pl.place, ll, pl.district, pl["pop"], strict=True)]
    data = {"osm_date": OSM_DATE, "landcover_date": WC_DATE, "province": rings(prov, 60),
            "districts": [{"name": n, "rings": rings(g, 60)} for n, g in zip(dist["name"], dist.geometry, strict=True)],
            "boundaries": [{"name": n, "rings": rings(g, 15)} for n, g in zip(hood["name"], hood.geometry, strict=True)],
            "facilities": facilities(p, m, prov), "places": places}
    f = OUT / "harita.json"
    f.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    inside = gpd.GeoSeries(gpd.points_from_xy(*pts.T), crs=CRS).within(prov).to_numpy()
    print("ilçe", sorted(dist["name"]), "| yer", len(places), "| nüfussuz", sum(q[5] is None for q in places), "| mahalle sınırı", len(hood))
    print({k: len(v) for k, v in data["facilities"].items()}, f.stat().st_size // 1024, "KB")
    print("HRSL il toplamı", round(pop[inside].sum()), "| yerleşimlere atanan", sum(q[5] or 0 for q in places))
    print([q for q in places if q[0] in ("Kayaköy", "Ölüdeniz", "Ovacık", "Fethiye", "Marmaris", "Bodrum")])


def _tile(job: tuple) -> int:
    z, x, y, src, tr, outline = job
    n, half = 2 ** z, 20037508.342789244
    s = 2 * half / n
    b = (-half + x * s, half - (y + 1) * s, -half + (x + 1) * s, half - y * s)
    out, t = np.zeros((256, 256), np.uint8), from_bounds(*b, 256, 256)
    reproject(np.load(src, mmap_mode="r"), out, src_transform=tr, src_crs=4326, dst_transform=t, dst_crs=3857, resampling=Resampling.mode)
    out[geometry_mask([outline], (256, 256), t)] = 0            # il dışı boş: altlık harita görünür
    if not out.any():
        return 0
    f = OUT / f"arazi/{z}/{x}/{y}.png"
    f.parent.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(out, "P")
    im.putpalette([v for i in range(8) for v in (i, i, i)])     # 3 bitlik palet: kırmızı kanal = sınıf no
    im.save(f, optimize=True, bits=4)
    return f.stat().st_size


def _tile_xy(z: int, lon: float, lat: float) -> tuple[int, int]:
    return int((lon + 180) / 360 * 2 ** z), int((1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * 2 ** z)


def build_tiles() -> None:
    lut = np.zeros(256, np.uint8)
    for k, v in CLASSES.items():
        lut[k] = v
    with rasterio.open(WC, OVERVIEW_LEVEL=0) as src:             # 20 m yeterli: karolar en çok ~30 m
        win = window_from_bounds(*BBOX, src.transform).round_offsets().round_lengths()
        lc, tr = lut[src.read(1, window=win)], src.window_transform(win)
    src = CACHE / "landcover_20m.npy"
    np.save(src, lc)
    m = _layer("multipolygons")
    prov = m[(m.admin_level == "4") & (m.name == "Muğla")].to_crs(3857).geometry.iloc[0].simplify(30)
    jobs = []
    for z in ZOOMS:
        (x0, y0), (x1, y1) = _tile_xy(z, BBOX[0], BBOX[3]), _tile_xy(z, BBOX[2], BBOX[1])
        jobs += [(z, x, y, src, tr, prov) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    with ProcessPoolExecutor(8) as ex:
        sizes = [s for s in ex.map(_tile, jobs, chunksize=8) if s]
    print("karo", len(sizes), "toplam", round(sum(sizes) / 1e6, 1), "MB")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", choices=["harita", "arazi"])
    only = ap.parse_args().only
    OUT.mkdir(parents=True, exist_ok=True)
    if only != "arazi":
        build_info()
    if only != "harita":
        build_tiles()


if __name__ == "__main__":
    main()
