"""Konaklayan tahmini: resmî ilçe toplamı korunur, dağıtım aralık verir."""

import importlib.util
import json
from pathlib import Path

import numpy as np
import pytest

gpd = pytest.importorskip("geopandas")
pytest.importorskip("rasterio")
ROOT = Path(__file__).parents[1]


@pytest.fixture(scope="module")
def mod():
    spec = importlib.util.spec_from_file_location("build_pilot_map", ROOT / "scripts/build_pilot_map.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def test_district_total_is_kept_and_split_gives_a_range(mod):
    pt = gpd.points_from_xy
    pl = gpd.GeoDataFrame({"place": ["village", "village"]}, geometry=pt([0, 10_000], [0, 0]), crs=mod.CRS)
    stay = gpd.GeoDataFrame({"district": "Fethiye", "equal": 1.0, "by_type": [1, 1, 0.25], "by_area": [100.0, 100, 1000]},
                            geometry=pt([10, 20, 10_010], [0, 0, 0]), crs=mod.CRS)
    vis, g = mod.visitors(pl, stay)
    total = vis["districts"]["Fethiye"]
    assert (g[:, 0] <= g[:, 1]).all()
    assert g[0] / total == pytest.approx([0.75 * 200 / 1200, 1.25 * 2 / 2.25], rel=1e-3) and g[0, 0] / 0.75 + g[1, 1] / 1.25 == pytest.approx(total, rel=1e-3)
    assert max(vis["months"]) == 1 and vis["months"].index(1) == 7                       # en yoğun ay ağustos
    assert sum(vis["districts"].values()) == pytest.approx(vis["peak"], abs=10)


def test_published_map_data_agrees_with_official_totals():
    d = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))
    for name, total in d["visitors"]["districts"].items():
        v = np.array([p[6] or [0, 0] for p in d["places"] if p[4] == name]).reshape(-1, 2).sum(0)
        assert v[0] <= total * 1.05, name                                                 # alt sınırların toplamı resmî sayıyı aşamaz
