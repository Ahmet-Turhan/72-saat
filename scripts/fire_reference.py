"""EFFIS yanık alan sınırlarını (MODIS tabanlı, yıllık katman) yangın bölgeleri için indirir.

Çıktı: data/raw/effis/effis_ba_<yıl>.geojson (EPSG:4326, boylam-enlem sırası).
Kullanım: python -I scripts/fire_reference.py
"""

from __future__ import annotations

import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

import geopandas as gpd
import shapely

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from saat72.regions import areas

WFS = "https://maps.effis.emergency.copernicus.eu/effis"
OUT = ROOT / "data/raw/effis"


def fetch(year: int, bbox: tuple[float, float, float, float]) -> gpd.GeoDataFrame:
    lon0, lat0, lon1, lat1 = bbox
    q = {"SERVICE": "WFS", "VERSION": "1.1.0", "REQUEST": "GetFeature",
         "TYPENAME": f"modis.ba.poly.{year}", "OUTPUTFORMAT": "GML2",
         # WFS 1.1 + EPSG:4326: eksen sırası enlem, boylam
         "BBOX": f"{lat0},{lon0},{lat1},{lon1},EPSG:4326"}
    with urllib.request.urlopen(f"{WFS}?{urllib.parse.urlencode(q)}", timeout=180) as r:
        data = r.read()
    with tempfile.NamedTemporaryFile(suffix=".gml", delete=False) as f:
        f.write(data)
    g = gpd.read_file(f.name)
    Path(f.name).unlink()
    g["geometry"] = shapely.transform(g.geometry.values, lambda xy: xy[:, ::-1])  # enlem-boylam → boylam-enlem
    g = g.set_crs(4326, allow_override=True)
    for c in ("AREA_HA", "id"):
        g[c] = g[c].astype(float if c == "AREA_HA" else int)
    return g.drop(columns=["gml_id"], errors="ignore")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    # yıl başına tek istek: ayardaki arama kutularının birleşimi
    req: dict[int, tuple[list[int], list[list[float]]]] = {}
    for a in areas("wildfire").values():
        r = a.reference
        if r and r["source"] == "effis":
            ids, boxes = req.setdefault(r["year"], ([], []))
            ids.append(r["id"])
            boxes.append(r["search_bbox"])
    for year, (ids, boxes) in req.items():
        bbox = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
        g = fetch(year, bbox)
        missing = set(ids) - set(g["id"])
        if missing:
            sys.exit(f"{year}: EFFIS'te bulunamadı: {sorted(missing)}")
        f = OUT / f"effis_ba_{year}.geojson"
        g.to_file(f, driver="GeoJSON")
        big = g[g.AREA_HA >= 1000].sort_values("AREA_HA", ascending=False)
        print(f"{f.relative_to(ROOT)}: {len(g)} sınır, 1000 ha ve üstü: "
              + ", ".join(f"{i} ({h:,.0f} ha)" for i, h in zip(big.id, big.AREA_HA)))


if __name__ == "__main__":
    main()
