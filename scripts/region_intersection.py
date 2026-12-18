"""Maxar öncesi/sonrası görüntü kapsamı × EMS grading AOI kesişimi.

Her EMS AOI için: öncesi, sonrası ve ikisinin birlikte kapsadığı alan oranı, en erken sonrası görüntü saati,
bina sayısı ve hasar dağılımı (kapsanan alan içinde). Çıktı: reports/region_intersection.csv + .html harita.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from zipfile import ZipFile

import folium
import geopandas as gpd
import pandas as pd

QUAKE = pd.Timestamp("2023-02-06T01:17:00Z")  # Mw 7.8 ana şok (UTC)
UTM = 32637  # bölge için metrik projeksiyon
RAW = Path("data/raw")
OUT = Path("reports")


def buildings(zpath: Path) -> gpd.GeoDataFrame:
    parts = []
    for n in ZipFile(zpath).namelist():
        if re.search(r"_builtUp[AP]_r\d+_v\d+\.shp$", n):
            g = gpd.read_file(f"zip://{zpath.as_posix()}!{n}").to_crs(UTM)
            g["geometry"] = g.geometry.representative_point()
            parts.append(g[["damage_gra", "geometry"]])
    return pd.concat(parts, ignore_index=True) if parts else gpd.GeoDataFrame(columns=["damage_gra", "geometry"], crs=UTM)


def main() -> None:
    mx = gpd.read_file(RAW / "maxar/inventory.geojson").to_crs(UTM)
    mx["t"] = pd.to_datetime(mx["datetime"], utc=True)
    pre, post = mx[mx.t < QUAKE], mx[mx.t >= QUAKE]
    pre_u, post_u = pre.union_all(), post.union_all()

    aois = gpd.read_file(RAW / "ems/aoi_inventory.geojson").to_crs(UTM)
    # her AOI için en güncel ürün: MONIT02 > MONIT01 > PRODUCT (ilk ürünler hasarı eksik gösteriyor)
    aois["rank"] = aois["product"].map(lambda p: 0 if p == "PRODUCT" else int(p[-2:]))
    aois = aois.sort_values("rank").groupby("aoi").tail(1).copy()
    rows = []
    for _, a in aois.iterrows():
        g = a.geometry
        both = g.intersection(pre_u).intersection(post_u)
        p_hit = post[post.intersects(g)]
        pre_hit = pre[pre.intersects(g)]
        b = buildings(RAW / "ems/zips" / a["file"])
        b_in = b[b.within(both)] if not both.is_empty else b.iloc[0:0]
        vc = b_in["damage_gra"].value_counts()
        rows.append({
            "aoi": a["aoi"], "name": a["name"].split(" / ")[3], "product": a["product"],
            "area_km2": round(g.area / 1e6, 1),
            "pre_cov": round(g.intersection(pre_u).area / g.area, 2),
            "post_cov": round(g.intersection(post_u).area / g.area, 2),
            "both_cov": round(both.area / g.area, 2),
            "first_post_utc": p_hit.t.min().strftime("%m-%d %H:%M") if len(p_hit) else None,
            "post_minus_quake_h": round((p_hit.t.min() - QUAKE).total_seconds() / 3600, 1) if len(p_hit) else None,
            "latest_pre": pre_hit.t.max().strftime("%Y-%m-%d") if len(pre_hit) else None,
            "post_offnadir_min": round(p_hit.off_nadir.min(), 1) if len(p_hit) else None,
            "post_cloud_min": p_hit.cloud.min() if len(p_hit) else None,
            "bld_in_both": len(b_in),
            "destroyed": int(vc.get("Destroyed", 0)), "damaged": int(vc.get("Damaged", 0)),
            "possibly": int(vc.get("Possibly damaged", 0)), "no_damage": int(vc.get("No visible damage", 0)),
            "geometry": g,
        })
    res = gpd.GeoDataFrame(rows, crs=UTM).sort_values("bld_in_both", ascending=False)
    OUT.mkdir(exist_ok=True)
    res.drop(columns="geometry").to_csv(OUT / "region_intersection.csv", index=False)
    pd.set_option("display.width", 250)
    print(res.drop(columns="geometry").to_string(index=False))

    # interaktif harita: öncesi (mavi), sonrası (turuncu), EMS AOI (kırmızı)
    m = folium.Map(location=[37.3, 37.0], zoom_start=8, tiles="OpenStreetMap")
    for geom, color, name in ((pre_u, "#1f77b4", "Maxar pre"), (post_u, "#ff7f0e", "Maxar post")):
        folium.GeoJson(gpd.GeoSeries([geom], crs=UTM).to_crs(4326).simplify(0.001).__geo_interface__, name=name,
                       style_function=lambda _, c=color: {"color": c, "fillOpacity": 0.15, "weight": 1}).add_to(m)
    folium.GeoJson(res.to_crs(4326).drop(columns=[]), name="EMS AOI",
                   style_function=lambda _: {"color": "#d62728", "fillOpacity": 0, "weight": 2},
                   tooltip=folium.GeoJsonTooltip(["aoi", "name", "both_cov", "bld_in_both", "destroyed", "damaged", "first_post_utc"])).add_to(m)
    folium.LayerControl().add_to(m)
    m.save(OUT / "region_intersection.html")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
