"""İnternetsiz harita: karo servisi ve kıyı çizgisinden deniz alanı."""

import gzip
import importlib.util
import sqlite3
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saat72.api import basemap
from saat72.api.app import app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(basemap, "FILE", tmp_path / "altlik.db")
    return TestClient(app)


def test_tiles_are_served_from_the_file(client):
    assert client.get("/api/map/vector/10/590/398").status_code == 503       # dosya yok
    db = sqlite3.connect(basemap.FILE)
    db.execute("CREATE TABLE tile (layer TEXT, z INT, x INT, y INT, data BLOB, PRIMARY KEY (layer, z, x, y))")
    db.executemany("INSERT INTO tile VALUES (?,10,590,398,?)", [("vector", gzip.compress(b"karo" * 500)), ("dem", b"RIFF")])
    db.commit()
    db.close()
    r = client.get("/api/map/vector/10/590/398")
    assert r.content == b"karo" * 500 and r.headers["content-encoding"] == "gzip"      # bir kez sıkışık, iki kez değil
    assert client.get("/api/map/dem/10/590/398").headers["content-type"] == "image/webp"
    assert client.get("/api/map/vector/10/591/398").status_code == 204
    assert client.get("/api/map/vector/10/5000/398").status_code == 404
    assert client.get("/api/map/gizli/10/590/398").status_code == 422


def test_sea_is_right_of_the_coast_and_islands_are_land():
    gpd = pytest.importorskip("geopandas")
    pytest.importorskip("rasterio")
    from shapely.geometry import LineString, Point, box
    path = Path(__file__).parents[1] / "scripts/build_basemap.py"
    spec = importlib.util.spec_from_file_location("build_basemap", path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["build_basemap"] = mod
    spec.loader.exec_module(mod)
    coast = gpd.GeoSeries([LineString([(27, 37), (28.5, 37)]), LineString([(28.5, 37), (30, 37)])])   # doğuya giden kıyı: güney deniz
    s = mod.sea(coast, gpd.GeoSeries([box(28, 36.5, 28.1, 36.6)]))
    assert s.contains(Point(28.5, 36.6)) and not s.contains(Point(28.5, 37.2)) and not s.contains(Point(28.05, 36.55))
