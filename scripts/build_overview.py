"""Uzak görünüm: Muğla dışına çıkınca boş ekran yerine ülke ve il sınırları → web/public/pilot/genel.json

Kaynak: Natural Earth (kamu malı). Dosyalar data/raw/naturalearth/ içinde: admin1.geojson (10m iller), countries.geojson (50m ülkeler).
Kullanım: python -I scripts/build_overview.py
"""

from __future__ import annotations

import json
from pathlib import Path

import geopandas as gpd
from shapely.geometry import box, mapping
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw/naturalearth"
FRAME = box(16, 29, 49, 47)
DATA_BOX = box(27.15, 36.25, 29.85, 37.65)                     # içi ayrıntılı haritadan gelir


def _round(c):
    return round(c, 3) if isinstance(c, float) else [_round(v) for v in c]


def main() -> None:
    a = gpd.read_file(RAW / "admin1.geojson")
    tr = a[a.iso_a2 == "TR"][["name", "name_tr", "geometry"]]
    land = gpd.read_file(RAW / "countries.geojson")
    land = land[(land.ADM0_A3 != "TUR") & land.intersects(FRAME)]
    sea = FRAME.difference(unary_union([*land.geometry.simplify(0.01), *tr.geometry.simplify(0.005)])).buffer(0)
    out = [{"type": "Feature", "properties": {"k": "deniz", "name": None}, "geometry": sea.difference(DATA_BOX)},
           {"type": "Feature", "properties": {"k": "deniz-ic", "name": None}, "geometry": sea.intersection(DATA_BOX)}]   # karolar 6. düzeyden önce yok
    for name, g in zip(land.NAME_TR, land.geometry.intersection(FRAME).simplify(0.01), strict=True):
        out.append({"type": "Feature", "properties": {"k": "ulke", "name": name}, "geometry": g})
    for n, t, g in zip(tr["name"], tr.name_tr, tr.geometry.simplify(0.005), strict=True):
        name = (t if isinstance(t, str) else n).removesuffix(" ili").removesuffix(" İli")
        out.append({"type": "Feature", "properties": {"k": "il", "name": name}, "geometry": g})
        p = g.representative_point()
        out.append({"type": "Feature", "properties": {"k": "ad", "name": name}, "geometry": p})
    for f in out:
        m = mapping(f["geometry"])
        f["geometry"] = {"type": m["type"], "coordinates": _round(json.loads(json.dumps(m["coordinates"])))}
    f = ROOT / "web/public/pilot/genel.json"
    f.write_text(json.dumps({"type": "FeatureCollection", "features": out}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(len(tr), "il", len(land), "ülke", f.stat().st_size // 1024, "KB", sorted(p["properties"]["name"] for p in out if p["properties"]["k"] == "ad")[:12])


if __name__ == "__main__":
    main()
