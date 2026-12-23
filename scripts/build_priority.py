"""250 m hücre bazında öncelik, belirsizlik, gerekçe ve duyarlılık analizi.

Girdi: hasar katmanı (data/processed/damage/<bölge>_microsoft.geojson), Microsoft ayak izleri, Meta HRSL nüfus,
USGS ShakeMap (MMI), OSM yol ağı (Geofabrik PBF) − EMS hasarlı yol parçaları. Ayarlar: configs/priority.toml.
Çıktı: data/processed/priority/<bölge>_cells.geojson, reports/priority_<bölge>_top10.csv,
reports/priority_sensitivity.csv, reports/priority_summary.json
Kullanım: uv run python -I scripts/build_priority.py [--regions Islahiye ...]
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import tomllib
from pathlib import Path

import geopandas as gpd
import networkx as nx
import numpy as np
import pandas as pd
import pyogrio
import rasterio
import requests
import shapely
from rasterio.windows import from_bounds
from scipy.stats import kendalltau

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from footprint_coverage import MS_INDEX, ems_layer, ms_buildings
from infer_turkey import region_area

from saat72.grid import make_grid
from saat72.priority.scoring import (
    access_score,
    combine_uncertainty,
    explain,
    normalize,
    top_k_overlap,
    weighted_geomean,
)
from saat72.regions import Area, areas

RAW = ROOT / "data/raw"


def cell_key(x: np.ndarray, y: np.ndarray, cell: float) -> pd.Series:
    return pd.Series(np.floor(x / cell).astype(int).astype(str)) + "_" + pd.Series(np.floor(y / cell).astype(int).astype(str))


def buildings(area: Area, cfg: dict, crs: str, index: pd.DataFrame) -> gpd.GeoDataFrame:
    """Hasar tahmini olan binalar + görüntü kapsamı dışında kalan Microsoft binaları (tahminsiz).

    Görüntüsüz (senaryo) bölgede yalnız Microsoft ayak izleri döner; hasar tahmini yoktur (imaged = False).
    """
    if not area.imagery:
        ms = ms_buildings(tuple(gpd.GeoSeries([area.polygon(crs)], crs=crs).to_crs(4326).total_bounds), index).to_crs(crs)
        b = ms[ms.centroid.within(area.polygon(crs))].reset_index(drop=True)[["geometry"]]
        b = b.assign(p_damaged=np.nan, entropy=np.nan, shift_reliable=False, damaged=False, imaged=False)
        b["fp_area"] = b.area
        return gpd.GeoDataFrame(b, geometry="geometry", crs=crs)
    pred = gpd.read_file(ROOT / f"data/processed/damage/{area.name}_microsoft.geojson").to_crs(crs)
    poly = area.polygon(crs)
    imaged_area = region_area(area, pd.read_csv(RAW / "maxar/selection.csv", dtype={"quadkey": str})).iloc[0]
    ms = ms_buildings(tuple(gpd.GeoSeries([poly], crs=crs).to_crs(4326).total_bounds), index).to_crs(crs)
    c = ms.centroid
    outside = ms[c.within(poly) & ~c.within(imaged_area)].copy()
    min_valid = cfg["uncertainty"]["min_valid"]
    pred["imaged"] = (pred.valid_pre >= min_valid) & (pred.valid_post >= min_valid)
    outside["imaged"] = False
    b = pd.concat([pred, outside], ignore_index=True)
    b["fp_area"] = b.area
    return gpd.GeoDataFrame(b, geometry="geometry", crs=crs)


def road_network(poly, crs: str, cfg: dict, ems_aoi: str | None) -> tuple[gpd.GeoDataFrame, int]:
    """Sürülebilir OSM yolları, kesişimlerde bölünmüş; EMS hasarlı parçalar (varsa) çıkarılır; ana bağlı bileşen."""
    a = cfg["access"]
    bounds4326 = gpd.GeoSeries([poly.buffer(2000)], crs=crs).to_crs(4326).total_bounds
    pbf = max(ROOT.glob(a["osm_pbf"]))
    hw = ",".join(f"'{h}'" for h in a["drivable"])
    lines = pyogrio.read_dataframe(pbf, layer="lines", bbox=tuple(bounds4326), columns=["highway"],
                                   where=f"highway IN ({hw})").to_crs(crs)
    seg = gpd.GeoDataFrame(geometry=list(shapely.unary_union(lines.geometry.values).geoms), crs=crs)  # düğümleme
    # düğümlemede kaybolan yol sınıfı: parçanın orta noktasına en yakın özgün çizgiden
    mid = gpd.GeoDataFrame(geometry=seg.geometry.interpolate(0.5, normalized=True), crs=crs)
    seg["highway"] = gpd.sjoin_nearest(mid, lines[["highway", "geometry"]]).groupby(level=0).highway.first()
    dmg = ems_layer(ems_aoi, "transportationL") if ems_aoi else gpd.GeoDataFrame(geometry=[], crs=4326)
    removed = 0
    if len(dmg):
        dmg = dmg[dmg.damage_gra.isin(["Damaged", "Destroyed"])].to_crs(crs)
        if len(dmg):
            zone = dmg.buffer(a["damaged_road_buffer_m"]).union_all()
            share = seg.intersection(zone).length / seg.length.clip(lower=1e-6)
            removed = int((share >= a["damaged_road_overlap"]).sum())
            seg = seg[share < a["damaged_road_overlap"]]
    G = nx.Graph()
    for i, geom in enumerate(seg.geometry):
        cs = geom.coords
        G.add_edge(tuple(np.round(cs[0], 1)), tuple(np.round(cs[-1], 1)), i=i)
    main = max(nx.connected_components(G), key=len)
    keep = [d["i"] for u, v, d in G.edges(data=True) if u in main]
    return seg.iloc[sorted(keep)].reset_index(drop=True), removed


def population(grid: gpd.GeoDataFrame, crs: str, cell: float, source: str) -> pd.Series:
    b = grid.to_crs(4326).total_bounds
    with rasterio.open(source) as src:
        win = from_bounds(*b, src.transform).round_offsets().round_lengths()
        a = src.read(1, window=win)
        tr = src.window_transform(win)
    rows, cols = np.nonzero(np.isfinite(a) & (a > 0))
    xs, ys = rasterio.transform.xy(tr, rows, cols)
    pts = gpd.GeoSeries(gpd.points_from_xy(xs, ys), crs=4326).to_crs(crs)
    key = cell_key(pts.x.to_numpy(), pts.y.to_numpy(), cell)
    return pd.Series(a[rows, cols]).groupby(key).sum()


def shaking(grid: gpd.GeoDataFrame, sources: tuple[dict, ...]) -> pd.DataFrame:
    """Olayın ShakeMap ızgaralarından hücre merkezindeki MMI (mmi_1, mmi_2, …) ve en büyüğü."""
    c = grid.to_crs(4326).centroid
    out = {}
    for i, s in enumerate(sources, start=1):
        with rasterio.open(f"/vsizip/{(ROOT / s['file']).as_posix()}/{s['layer']}") as src:
            out[f"mmi_{i}"] = [v[0] for v in src.sample(zip(c.x, c.y, strict=True))]  # CRS yok: coğrafi (WGS84)
    df = pd.DataFrame(out, index=grid.index)
    df["mmi_max"] = df.max(axis=1)
    return df


def sensitivity(comp: dict, weights: dict, factors: list[float], k: int, region: str, layer: str) -> list[dict]:
    base = weighted_geomean(comp, weights)
    active = base > 0
    rows = []
    for name, wv in weights.items():
        for f in factors:
            w = dict(weights) | {name: wv * f}
            s = weighted_geomean(comp, w)
            tau = kendalltau(base[active], s[active]).statistic if active.sum() > 2 else np.nan
            rows.append({"region": region, "layer": layer, "weight": name, "factor": f,
                         f"top{k}_overlap": top_k_overlap(base, s, k), "kendall_tau": round(float(tau), 4)})
    return rows


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--regions", nargs="+", default=list(areas("earthquake")))
    args = ap.parse_args()
    cfg = tomllib.loads((ROOT / "configs/priority.toml").read_text(encoding="utf-8"))
    cell = cfg["grid"]["cell_m"]
    q = cfg["normalize"]["quantile"]
    index = pd.read_csv(io.StringIO(requests.get(MS_INDEX, timeout=300).text))
    sel = pd.read_csv(RAW / "maxar/selection.csv")
    out_dir = ROOT / "data/processed/priority"
    out_dir.mkdir(parents=True, exist_ok=True)
    sens_rows, summary = [], {}

    for region, area in areas("earthquake").items():
        if region not in args.regions:
            continue
        crs = area.crs
        poly = area.polygon(crs)
        grid = make_grid(poly, cell, crs)
        b = buildings(area, cfg, crs, index)
        c = b.centroid
        b["cell_id"] = cell_key(c.x.to_numpy(), c.y.to_numpy(), cell).to_numpy()

        # Hasar: beklenen hasarlı bina sayısı; görüntüsü olmayan binalara bölge ortalaması (belirsizlik = 1)
        scenario = not area.imagery  # görüntüsüz senaryo: hasar katmanı hiç gelmez, öncelik = ön tahmin
        rate = 0.0 if scenario else float(b.loc[b.imaged, "p_damaged"].mean())
        b["p_dmg_used"] = np.where(b.imaged, b.p_damaged.fillna(rate), rate)
        b["dmg_area"] = b.p_dmg_used * b.fp_area  # hasar bileşeni: beklenen hasarlı taban alanı (D-016)
        b["entropy"] = b.entropy.fillna(1.0)
        b["align_bad"] = (~b.shift_reliable.fillna(False).astype(bool)) & b.imaged

        # Erişim: binadan ana yol ağına uzaklık (hücre medyanı)
        roads, removed = road_network(poly, crs, cfg, area.ems_aoi)
        near = gpd.sjoin_nearest(b[["geometry"]], roads, how="left", max_distance=3000, distance_col="road_m")
        b["road_m"] = near.groupby(level=0).road_m.min()

        w = b.fp_area
        agg = b.assign(w=w, we=w * b.entropy, wn=w * (~b.imaged), wa=w * b.align_bad).groupby("cell_id").agg(
            n_buildings=("geometry", "size"), footprint_m2=("fp_area", "sum"), exp_damaged=("p_dmg_used", "sum"),
            exp_damaged_m2=("dmg_area", "sum"),
            n_damaged_decision=("damaged", lambda s: int(s.fillna(False).astype(bool).sum())),
            road_m=("road_m", "median"), w=("w", "sum"), we=("we", "sum"), wn=("wn", "sum"), wa=("wa", "sum"))
        g = grid.merge(agg, left_on="cell_id", right_index=True, how="left")
        cols = ["n_buildings", "footprint_m2", "exp_damaged", "exp_damaged_m2", "n_damaged_decision"]
        g[cols] = g[cols].fillna(0)
        g["population"] = g.cell_id.map(population(grid, crs, cell, area.population_source())).fillna(0.0)
        g = pd.concat([g, shaking(g, area.event.shaking)], axis=1)

        # Bileşenler (0..1)
        has_b = g.n_buildings > 0
        comp_post = {"damage": normalize(g.exp_damaged_m2, q), "population": normalize(g.population, q),
                     "access": np.where(has_b, access_score(g.road_m, cfg["access"]["scale_m"]), 0.0)}
        sh = cfg["shaking"]
        comp_pre = {"shaking": np.clip((g.mmi_max - sh["mmi_low"]) / (sh["mmi_high"] - sh["mmi_low"]), 0, 1),
                    "population": comp_post["population"], "buildings": normalize(g.footprint_m2, q),
                    "access": comp_post["access"]}
        g["priority_pre"] = weighted_geomean(comp_pre, cfg["weights"]["pre"]).round(4)
        if scenario:  # hasar bileşeni yok (NaN); karar boyunca ön tahmin geçerli
            g["priority"] = g.priority_pre
            comp_post = comp_post | {"damage": np.full(len(g), np.nan)}
        else:
            g["priority"] = weighted_geomean(comp_post, cfg["weights"]["post"]).round(4)
        for k, v in comp_post.items():
            g["c_" + k] = np.round(v, 4)
        for k, v in comp_pre.items():
            g["cpre_" + k] = np.round(v, 4)
        g = pd.concat([g, explain(comp_pre, g.priority_pre.to_numpy()) if scenario
                       else explain(comp_post, g.priority.to_numpy())], axis=1)

        # Belirsizlik (ayrı değer, D-003)
        u = cfg["uncertainty"]
        wsum = g.w.replace(0, np.nan)
        parts = {"model": (g.we / wsum).fillna(0), "no_image": (g.wn / wsum).fillna(0),
                 "alignment": (g.wa / wsum).fillna(0)}
        g["uncertainty"] = np.where(has_b, combine_uncertainty(parts, u), 0.0).round(4)
        for k, v in parts.items():
            g["u_" + k] = v.round(4)
        g["drone_value"] = (g.priority * g.uncertainty).round(4)  # İHA görev değeri (D-003)
        g["rank"] = g.priority.rank(ascending=False, method="first").astype(int)
        g["rank_pre"] = g.priority_pre.rank(ascending=False, method="first").astype(int)
        g = g.drop(columns=["w", "we", "wn", "wa"])

        g.to_crs(4326).to_file(out_dir / f"{region}_cells.geojson", driver="GeoJSON")
        if scenario:  # panel için ayak izleri (hasar tahmini olmadan)
            b[["cell_id", "fp_area", "geometry"]].to_crs(4326).to_file(out_dir / f"{region}_buildings.geojson",
                                                                        driver="GeoJSON")
        top = g.sort_values("rank").head(10)[["rank", "cell_id", "priority", "exp_damaged_m2", "exp_damaged", "population", "road_m",
                                              "c_damage", "c_population", "c_access", "top_driver",
                                              "uncertainty", "rank_pre"]]
        top.to_csv(ROOT / f"reports/priority_{region}_top10.csv", index=False)
        k = cfg["sensitivity"]["top_k"]
        if not scenario:
            sens_rows += sensitivity(comp_post, cfg["weights"]["post"], cfg["sensitivity"]["factors"], k, region, "post")
        sens_rows += sensitivity(comp_pre, cfg["weights"]["pre"], cfg["sensitivity"]["factors"], k, region, "pre")
        post_t = None if scenario else pd.to_datetime(sel[(sel.region == area.imagery) & (sel.phase == "post")].datetime).min()
        active = g.priority > 0
        summary[region] = {
            "event": area.event.key, "hazard": area.event.hazard, "role": area.role, "crs": crs,
            "cells": len(g), "cells_with_buildings": int(has_b.sum()), "buildings": len(b),
            "buildings_without_imagery": int((~b.imaged).sum()), "damaged_roads_removed": removed,
            "population": round(float(g.population.sum())), "exp_damaged": round(float(g.exp_damaged.sum()), 1),
            "exp_damaged_m2": round(float(g.exp_damaged_m2.sum())),
            "damage_layer_available_utc": None if scenario else post_t.isoformat(),
            f"top{k}_overlap_pre_vs_post": None if scenario else top_k_overlap(g.priority.to_numpy(), g.priority_pre.to_numpy(), k),
            "kendall_tau_pre_vs_post": None if scenario else
            round(float(kendalltau(g.priority[active], g.priority_pre[active]).statistic), 4),
            "mmi_range_buildings": [round(float(g.mmi_max[has_b].min()), 2), round(float(g.mmi_max[has_b].max()), 2)],
            "uncertainty_mean": round(float(g.uncertainty[has_b].mean()), 4),
        }
        print(region, json.dumps(summary[region], ensure_ascii=False), flush=True)

    sens = pd.DataFrame(sens_rows)
    path = ROOT / "reports/priority_sensitivity.csv"
    if path.exists():  # başka bölgelerin sonuçlarını koru
        old = pd.read_csv(path)
        sens = pd.concat([old[~old.region.isin(sens.region.unique())], sens], ignore_index=True)
    sens.to_csv(path, index=False)
    sp = ROOT / "reports/priority_summary.json"
    old = json.loads(sp.read_text(encoding="utf-8")) if sp.exists() else {}
    sp.write_text(json.dumps(old | summary, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
