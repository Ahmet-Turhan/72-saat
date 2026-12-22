import pytest

from saat72 import regions
from saat72.regions import area, areas, utm_crs


def test_utm_zone():
    assert utm_crs(36.6, 37.0) == "EPSG:32637"   # Hatay / Gaziantep
    assert utm_crs(29.1, 36.6) == "EPSG:32635"   # Fethiye
    assert utm_crs(-70.0, -33.0) == "EPSG:32719"


def test_configured_areas():
    a = areas()
    assert list(a) == ["Islahiye", "Antakya", "Osmaniye", "Kahramanmaras"]
    assert [n for n, x in a.items() if x.headline] == ["Islahiye", "Antakya", "Osmaniye"]
    for x in a.values():
        assert x.event.hazard == "earthquake" and len(x.event.shaking) == 2


@pytest.mark.skipif(not (regions.ROOT / "data/raw/ems/aoi_inventory.geojson").exists(),
                    reason="EMS AOI envanteri yerel veri (CI'da yok)")
def test_configured_boundaries():
    for x in areas().values():
        assert x.crs == "EPSG:32637"   # otomatik UTM, sınırın merkezinden
        assert x.polygon(x.crs).area > 1e6
        assert x.population_source().endswith("lat_30_lon_30_general-v1.5.3.tif")


def test_new_area_is_config_only(tmp_path, monkeypatch):
    # yeni bölge = sadece config: bbox sınırı, otomatik UTM ve nüfus karosu
    cfg = tmp_path / "regions.toml"
    cfg.write_text('''
[defaults]
population_url = "https://x/cog_globallat_{lat}_lon_{lon}.tif"
[events.ev]
hazard = "earthquake"
origin_utc = "2020-01-01T00:00:00Z"
[areas.Fethiye]
event = "ev"
role = "scenario"
boundary = { source = "bbox", bbox = [29.08, 36.60, 29.15, 36.66] }
''', encoding="utf-8")
    monkeypatch.setattr(regions, "CONFIG", cfg)
    f = area("Fethiye")
    assert f.crs == "EPSG:32635" and f.role == "scenario" and not f.headline
    assert f.population_source() == "/vsicurl/https://x/cog_globallat_30_lon_0.tif"
    assert f.imagery is None and f.ems_aoi is None
    with pytest.raises(KeyError):
        area("Islahiye")
