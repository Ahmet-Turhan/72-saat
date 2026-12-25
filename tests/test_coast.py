"""Kıyı bölümüne giden verinin harita ve resmî toplanma alanı listesiyle tutarlılığı."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
load = lambda p: json.loads((ROOT / p).read_text(encoding="utf-8"))
COAST, READY, MAP = load("web/src/pilot/kiyi.json"), load("web/src/pilot/hazirlik.json"), load("web/public/pilot/harita.json")
PLACES = {f"{p[2]},{p[3]}": p for p in MAP["places"]}
NAMED = {(PLACES[k][0], PLACES[k][4]): v for k, v in COAST["places"].items()}


def test_no_area_is_both_forbidden_and_recommended():
    low, high = set(COAST["areas_low"]), set(COAST["areas_high"])
    assert low and high and not low & high and max(low | high) < len(READY["areas"])


def test_coastal_places_are_on_the_map_and_inland_ones_are_not():
    assert set(COAST["places"]) <= set(PLACES)
    assert ("Çalış", "Fethiye") in NAMED and ("Göcek", "Fethiye") in NAMED
    assert ("Karamersin", "Fethiye") not in NAMED and not any(d in ("Yatağan", "Kavaklıdere") for _, d in NAMED)


def test_people_and_distances_are_possible():
    for key, (people, share, high, far) in COAST["places"].items():
        assert 0 <= far <= people <= PLACES[key][5] * 1.05 + 5 and 0 <= share <= 1
        assert high is None or (27 < high[0] < 30 and 36 < high[1] < 38 and 0 <= high[2] < 30)


def test_health_sites_on_the_low_coast_are_real_records():
    known = {(x[1], x[2]) for x in MAP["facilities"]["hospital"]}
    assert COAST["facilities"]["hospital"] and all(tuple(p) in known for p in COAST["facilities"]["hospital"])


def test_stream_areas_point_into_the_official_list():
    low = load("web/src/pilot/alcak-alan.json")
    assert low and low == sorted(set(low)) and max(low) < len(READY["areas"])
