import pytest
from shapely.geometry import Point

from saat72 import regions
from saat72.regions import area, areas, utm_crs


def test_utm_zone():
    assert utm_crs(36.6, 37.0) == "EPSG:32637"   # Hatay / Gaziantep
    assert utm_crs(29.1, 36.6) == "EPSG:32635"   # Fethiye
    assert utm_crs(-70.0, -33.0) == "EPSG:32719"


def test_configured_areas():
    a = areas("earthquake")
    assert list(a) == ["Islahiye", "Antakya", "Osmaniye", "Kahramanmaras", "Fethiye"]
    assert [n for n, x in a.items() if x.headline] == ["Islahiye", "Antakya", "Osmaniye"]
    for x in a.values():
        assert x.event.hazard == "earthquake" and len(x.event.shaking) == 2
    assert a["Islahiye"].label == a["Islahiye"].label_tr == "İslahiye" and a["Antakya"].label == "Antakya"
    assert areas("wildfire")["MilasNorth"].label_tr == "Milas kuzeyi"
    # senaryo: görüntü ve EMS yok, sarsıntı 1957 ShakeMap Atlas ızgaralarından
    f = a["Fethiye"]
    assert f.role == "scenario" and f.imagery is None and f.ems_aoi is None
    assert f.crs == "EPSG:32635" and f.population_source().endswith("lat_30_lon_20_general-v1.5.2.tif")
    assert [s["id"] for s in f.event.shaking] == ["iscgem886445", "iscgem886448"]


@pytest.mark.skipif(not (regions.ROOT / "data/raw/ems/aoi_inventory.geojson").exists(),
                    reason="EMS AOI envanteri yerel veri (CI'da yok)")
def test_configured_boundaries():
    for x in areas("earthquake").values():
        if x.role == "scenario":
            continue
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
    # HRSL karoları 10° genişliğinde: 29° D → lon_20
    assert f.population_source() == "/vsicurl/https://x/cog_globallat_30_lon_20.tif"
    assert f.imagery is None and f.ems_aoi is None
    with pytest.raises(KeyError):
        area("Islahiye")


def test_wildfire_areas_configured():
    w = areas("wildfire")
    assert list(w) == ["Marmaris", "Koycegiz", "BodrumMilas", "MilasNorth", "Oludeniz"]
    for x in w.values():
        assert x.event.end_utc > x.event.origin_utc
        if x.role == "scenario":  # sentetik yangın: referans yok, tutuşma noktası bölge içinde
            assert x.reference is None and x.polygon(4326).contains(Point(x.scenario["ignition_lonlat"]))
        else:
            assert x.reference["source"] == "effis"
    assert set(areas()) == set(areas("earthquake")) | set(w)


@pytest.mark.skipif(not (regions.ROOT / "data/raw/effis/effis_ba_2021.geojson").exists(),
                    reason="EFFIS yanık alan dosyası yerel veri (CI'da yok)")
def test_wildfire_boundaries():
    for x in areas("wildfire").values():
        assert x.crs == "EPSG:32635"          # Muğla: UTM 35
        if x.reference is None:
            continue
        per = regions.effis_perimeter(x.reference["year"], x.reference["id"])
        assert x.polygon(4326).contains(per.iloc[0])



def test_event_names_have_turkish():
    # panel TR modunda olay adını Türkçe gösterir
    evs = {a.event.key: a.event for a in areas().values()}.values()
    assert evs and all(e.name_tr and e.name_tr != e.name for e in evs)
