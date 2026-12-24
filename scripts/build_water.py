"""Su noktaları, itfaiyeler ve büyük yerleşimler → src/saat72/api/su.json

Göl, gölet ve havuz için kıyının araç yoluna en yakın noktası yazılır: tankerin yanaşacağı yer merkez değil kıyıdır.
Önce: python -I scripts/build_pilot_map.py ve scripts/build_roads.py
Kullanım: python -I scripts/build_water.py  (ilk çalıştırma ülke dosyasını tarar, ~3 dk; sonra saklanan parçayı okur)
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pyogrio
from shapely import STRtree, linestrings, points, shortest_line
from shapely.ops import transform

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from build_pilot_map import BBOX, CACHE, CRS, OSM_DATE, PBF, _layer
from pyproj import Transformer

from saat72.api import roads, supply

SITES = "leisure = 'swimming_pool' OR man_made IN ('storage_tank','water_tower','reservoir_covered') OR landuse IN ('reservoir','basin')"
LAKE_M2, POOL_M2, FAR_M, TOWN = 1000, 100, 300, 2000
UP, DOWN = Transformer.from_crs(4326, CRS, always_xy=True).transform, Transformer.from_crs(CRS, 4326, always_xy=True).transform


def sites():
    f = CACHE / "mugla_water_sites.gpkg"
    if not f.exists():
        pyogrio.read_dataframe(PBF, layer="multipolygons", bbox=BBOX, where=SITES).to_file(f)
    return pyogrio.read_dataframe(f)


def main() -> None:
    s, m, info = sites().to_crs(CRS), _layer("multipolygons").to_crs(CRS), json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))
    s["geometry"], m["geometry"] = s.make_valid(), m.make_valid()
    prov = m[(m.admin_level == "4") & (m.name == "Muğla")].geometry.iloc[0].buffer(5000)
    tags = s.other_tags.fillna("")
    lake = m[((m.natural == "water") | (m.landuse == "reservoir")) & ~m.other_tags.fillna("").str.contains('"water"=>"(?:river|stream|canal|wastewater)"|"intermittent"=>"yes"|"salt"=>"yes"')]
    basin = s[(s.landuse == "basin") & ~tags.str.contains("wastewater|infiltration|detention") & ~s.osm_way_id.isin(m.osm_way_id.dropna())]
    kinds = [("lake", lake[lake.area >= LAKE_M2]), ("lake", basin[basin.area >= LAKE_M2]), ("pool", s[(s.leisure == "swimming_pool") & (s.area >= POOL_M2) & ~tags.str.contains('"access"=>"(?:private|no)"')]),
             ("tank", s[s.man_made.isin(["water_tower", "reservoir_covered"]) | (s.man_made == "storage_tank") & tags.str.contains('"content"=>"(?:drinking_)?water"')])]      # içeriği yazmayan depo yakıt olabilir
    net = [e[4] for e in roads.network()["edges"] if not e[2]]
    lines = [linestrings(list(zip(*UP(*zip(*g, strict=True)), strict=True))) for g in net]
    tree = STRtree(lines)
    out = []
    for kind, g in kinds:
        g = g[g.representative_point().within(prov)]
        near = tree.nearest(g.geometry.to_numpy())
        used = 0
        for name, geom, area, i in zip(g["name"], g.geometry, g.area, near, strict=True):
            link = shortest_line(geom, lines[i])
            if link.length <= FAR_M:
                x, y = DOWN(*link.coords[0])
                out.append([kind, name if isinstance(name, str) else None, round(x, 5), round(y, 5), round(area)])
                used += 1
        print(kind, len(g), "araç yoluna", FAR_M, "m içinde:", used)
    f = info["facilities"]
    out += [["hydrant", n, x, y, None] for n, x, y, *_ in f["hydrant"]]
    p = _layer("points")
    t = p.other_tags.fillna("")
    p = p[t.str.contains('"emergency"=>"water_tank"') & ~t.str.contains("cistern|bad water|name:de|historic")]      # tarihî sarnıç su deposu değildir
    out += [["tank", None, round(g.x, 5), round(g.y, 5), None] for g in p.geometry]
    towns = [[p[0], p[2], p[3], p[5]] for p in info["places"] if (p[5] or 0) >= TOWN and transform(UP, points(p[2], p[3])).within(prov)]
    data = {"osm_date": OSM_DATE, "water": out, "stations": [[n or "İtfaiye", x, y, a[0] if a else 0] for n, x, y, *a in f["fire_station"]], "towns": towns}
    supply.FILE.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("su", len(out), "itfaiye", len(data["stations"]), "büyük yerleşim", len(towns), "|", supply.FILE.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
