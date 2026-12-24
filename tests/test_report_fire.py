import copy
import json

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import report, report_fire


def _cell(i, first_h, pop, fp):
    return {"id": f"c{i}", "ring": [i * 3000, 0, i * 3000, 2200, i * 3000 + 2800, 2200, i * 3000 + 2800, 0],
            "c": [i * 3000 + 1400, 1100], "population": pop, "n_buildings": 2, "footprint_m2": fp, "road_m": 10.0,
            "c_access": 0.9, "first_h": first_h, "effis_frac": 1.0, "dnbr_frac": 0.8}


@pytest.fixture
def data():
    """06:00 UTC'de başlayan yangın; karar anları T+0, 6, 12 (12:00 ve 18:00 UTC). Gündüz 03:30–16:30 UTC."""
    meta = {"name": "F", "label": "Milas north", "label_tr": "Milas kuzeyi", "role": "headline", "hazard": "wildfire",
            "event": "Fire", "event_tr": "Yangın", "origin_utc": "2021-08-01T06:00:00Z", "horizon_h": 18.0,
            "population": 60, "buildings_total": 6, "aircraft": {"scooper": 1, "helicopter": 1}, "scenario": None,
            "validation": {"auc_threat": 0.9, "auc_baseline": 0.8, "useful_share": {"priority": 0.0, "threat_only": 0.04},
                           "exposure_share": {"priority": 0.0, "threat_only": 0.001}, "dnbr_f1": None, "reference_ha": 10}}
    fire = {"origin": [28.0, 37.0], "step_h": 6, "times": [0.0, 6.0, 12.0],
            "cells": [_cell(0, 1.0, 10.0, 50.0), _cell(1, 7.0, 20.0, 100.0), _cell(2, None, 30.0, 0.0)],
            "priority": [[900, 500, 100], [0, 400, 600], [0, 0, 0]], "threat": [[950, 600, 200], [0, 700, 650], [0, 0, 0]],
            "uncertainty": [0, 0, 0], "hotspots": [100, 100, 3100, 100], "hotspot_h": [1.0, 7.0],
            "water": [0, 10000], "water_kind": ["sea"], "perimeter": [[0, 0, 0, 2000, 6000, 2000]], "daylight_utc": [3.5, 16.5],
            "aircraft": {"priority": [[0.0, "scooper-1", "scooper", 0, 9000, 0], [6.0, "scooper-1", "scooper", 2, 8000, 0],
                                      [6.0, "helicopter-2", "helicopter", 1, 4000, 0]],
                         "threat_only": [[6.0, "scooper-1", "scooper", 1, 1, 0]]}}
    return [meta, fire]


def _scenario(data):
    d = copy.deepcopy(data)
    d[0] |= {"role": "scenario", "validation": None,
             "scenario": {"ignition_lonlat": [28.0, 37.0], "wind_to_deg": 350, "r_head_m_per_h": 746.2, "lb": 1.5}}
    d[1]["perimeter"] = []
    return d


def test_uses_last_published_decision(data):
    before, after = report_fire.summarize(*data, 5.99), report_fire.summarize(*data, 6.0)
    assert before["decision_h"] == 0.0 and [c["id"] for c in before["top"]] == ["c0", "c1", "c2"]
    assert after["decision_h"] == 6.0 and [c["id"] for c in after["top"]] == ["c2", "c1"]   # sıfır öncelik listede yok
    assert [(x["kind"], x["n"], x["cell"], x["lph"]) for x in after["sorties"]] == \
        [("scooper", 1, "c2", 8000), ("helicopter", 2, "c1", 4000)]


def test_state_grows_with_time_only(data):
    r = report_fire.summarize(*data, 6.0)
    assert (r["area_ha"], r["in_pop"], r["in_bld"], r["n_active"]) == (6.25, 10.0, 2, 1)
    assert all(c["reached"] is None for c in r["top"])           # T+7'de yanacak hücre T+6'da söylenmez
    later = report_fire.summarize(*data, 7.0)
    assert (later["area_ha"], later["n_active"]) == (12.5, 2)
    assert {c["id"]: c["reached"] for c in later["top"]} == {"c2": None, "c1": 7.0}
    assert report_fire.summarize(*data, 13.5)["n_active"] == 1   # 12 saatten eski sıcak nokta aktif değil


def test_final_perimeter_only_at_last_decision(data):
    assert report_fire.summarize(*data, 11.9)["map"]["perimeter"] == []
    assert len(report_fire.summarize(*data, 12.0)["map"]["perimeter"]) == 1


def test_aircraft_grounded_at_night(data):
    assert report_fire.summarize(*data, 10.4)["day"]             # 16:24 UTC
    night = report_fire.summarize(*data, 10.5)                   # 16:30 UTC
    assert not night["day"] and night["sorties"] == []


def test_languages_have_same_keys():
    assert report_fire.T["tr"].keys() == report_fire.T["en"].keys()


@pytest.mark.parametrize("lang", ["tr", "en"])
@pytest.mark.parametrize("t", [0.0, 6.0, 11.0, 18.0])   # gündüz, iki araç, gece, tehditsiz son an
def test_render(data, lang, t, caplog):
    for d in (data, _scenario(data)):
        assert report_fire.render(report_fire.summarize(*d, t), lang).startswith(b"%PDF-")
    assert "missing" not in caplog.text.lower()


def test_worse_result_is_stated(data, monkeypatch):
    # öncelikli plan karşılaştırmadan kötüyse rapor bunu yazar, iyiyse yazmaz
    said = []
    monkeypatch.setattr(report._Pdf, "text_block", lambda self, s, *a, **k: said.append(s))
    report_fire.render(report_fire.summarize(*data, 6.0), "tr")
    assert report_fire.T["tr"]["worse"] in said
    said.clear()
    data[0]["validation"]["useful_share"] = {"priority": 0.2, "threat_only": 0.04}
    report_fire.render(report_fire.summarize(*data, 6.0), "tr")
    assert report_fire.T["tr"]["worse"] not in said


def test_endpoint(data, tmp_path, monkeypatch):
    (tmp_path / "F").mkdir()
    (tmp_path / "areas.json").write_text(json.dumps([data[0], data[0] | {"name": "G"}]), encoding="utf-8")
    (tmp_path / "F" / "fire.json").write_text(json.dumps(data[1]), encoding="utf-8")
    monkeypatch.setattr(api, "DATA", tmp_path)
    api._areas.cache_clear()
    c = TestClient(api.app)
    ok = c.get("/api/areas/F/report.pdf", params={"t": 18, "lang": "en"})
    assert ok.status_code == 200 and ok.content.startswith(b"%PDF-")
    assert c.get("/api/areas/F/report.pdf", params={"t": 18.1}).status_code == 422
    assert c.get("/api/areas/G/report.pdf", params={"t": 1}).status_code == 404   # dışa aktarılmamış
    api._areas.cache_clear()
