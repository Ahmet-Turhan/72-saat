import copy
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import report

PANEL = Path(__file__).resolve().parents[1] / "data/panel"


def _cell(i, post, pre):
    return {"id": f"c{i}", "ring": [i * 3000, 0, i * 3000, 2200, i * 3000 + 2800, 2200, i * 3000 + 2800, 0],
            "c": [i * 3000 + 1400, 1100], "priority": post, "priority_pre": pre, "uncertainty": 0.4,
            "c_damage": 0.5, "c_population": 0.6, "c_access": 0.7,
            "cpre_shaking": 0.9, "cpre_population": 0.6, "cpre_buildings": 0.3, "cpre_access": 0.7}


@pytest.fixture
def data():
    """Üç hücreli küçük bölge: ön tahmin sırası c2, c1, c0; hasar katmanından sonra c0, c1, c2."""
    meta = {"name": "A", "role": "headline", "hazard": "earthquake", "event": "Quake", "event_tr": "İğneli şehir ĞÜŞÖÇ",
            "origin_utc": "2023-02-06T01:17:34Z", "damage_layer_h": 30.0, "damage_layer_utc": "2023-02-07T07:17:34+00:00",
            "horizon_h": 72.0, "drones_from_h": 3.0, "teams_from_h": 4.0, "drones": 1, "teams": 1,
            "buildings_total": 6, "population": 1234, "exp_damaged": 2.5}
    cells = {"origin": [36.0, 37.0], "cells": [_cell(0, 0.9, 0.1), _cell(1, 0.5, 0.5), _cell(2, 0.1, 0.9)]}
    buildings = {"cls": [0, 0, 1, 3, -1], "flag": [0, 2, 0, 1, 0]}
    opt = {"flights": [{"drone": 0, "start": 3.0, "end": 4.0, "visits": [[2, "scan", 3.1, 3.5], [1, "scan", 3.6, 3.9]]},
                       {"drone": 0, "start": 10.0, "end": 11.0, "visits": [[2, "scan", 10.2, 10.6]]}],
           "trips": [{"team": 0, "from": 3, "cell": 2, "depart": 4.0, "arrive": 5.0, "end": 7.0},
                     {"team": 0, "from": 2, "cell": 0, "depart": 7.0, "arrive": 8.0, "end": 9.0}]}
    timeline = {"origin": [36.0, 37.0], "launches": [[0, 0]], "optimized": opt}
    sim = {"optimized": {"verify_wmean_h": [1.0, 2.0, 3.0, 9.0], "team_wmean_h": [4.0, 5.0, 6.0, 7.0]},
           "baseline": {"verify_wmean_h": [2.0, 3.0, 4.0, 5.0], "team_wmean_h": [8.0, 9.0, 10.0, 11.0]}}
    return [meta, cells, buildings, timeline, sim]


def _scenario(data):
    d = copy.deepcopy(data)
    d[0] |= {"role": "scenario", "damage_layer_h": None, "damage_layer_utc": None}
    for c in d[1]["cells"]:
        c["c_damage"] = None
    return d


def test_ranking_switches_when_damage_layer_arrives(data):
    before, after = report.summarize(*data, 29.99), report.summarize(*data, 30.0)
    assert [c["id"] for c in before["top"]] == ["c2", "c1", "c0"]
    assert [c["id"] for c in after["top"]] == ["c0", "c1", "c2"]
    assert before["damage"] is None and before["top"][0]["uncertainty"] is None   # hasar bilgisi erken sızmaz
    assert after["damage"] == {"counts": {"no_damage": 2, "minor": 1, "major": 0, "destroyed": 1},
                               "no_image": 2, "flagged": 1, "expected": 2.5}


def test_cell_and_unit_status_at_time(data):
    r = report.summarize(*data, 4.5)
    assert {c["id"]: c["status"] for c in r["top"]} == {"c2": ("st_drone", 3.5), "c1": ("st_drone", 3.9),
                                                       "c0": ("st_pending", None)}
    assert r["drones"] == [{"id": 1, "status": "ground", "done": 2, "next": {"start": 10.0, "end": 11.0, "cells": 1}}]
    assert r["teams"][0]["status"] == "moving" and [n["cell"] for n in r["teams"][0]["next"]] == ["c2", "c0"]
    later = report.summarize(*data, 12.0)
    assert (later["n_seen"], later["n_reached"]) == (2, 2)
    assert later["top"][0]["status"] == ("st_team", 5.0)   # ekip varışı İHA gözleminden önce gelir
    assert later["drones"][0]["status"] == "finished" and later["teams"][0]["status"] == "idle"
    assert report.summarize(*data, 0.0)["drones"][0]["status"] == "waiting"


def test_label_and_local_time(data):
    assert report.summarize(*data, 0.0)["label"] == {"en": "A", "tr": "A"}   # eski veri paketi
    data[0] |= {"label": "Milas north", "label_tr": "Milas kuzeyi"}
    r = report.summarize(*data, 0.0)
    assert r["label"] == {"en": "Milas north", "tr": "Milas kuzeyi"}
    # yerel gün UTC'den farklı olabilir
    assert report._when(report.summarize(*data, 21.0)["utc"], report.T["tr"]) == \
        "2023-02-07 01:17 Türkiye saati, 2023-02-06 22:17 UTC"


def test_simulation_summary(data):
    s = report.summarize(*data, 0.0)["simulation"]
    assert (s["runs"], s["better"], s["optimized"]["median"], s["baseline"]["team_median"]) == (4, 0.75, 2.5, 9.5)


def test_scenario_never_has_damage(data):
    r = report.summarize(*_scenario(data), 72.0)
    assert not r["post"] and r["damage"] is None and r["damage_layer_utc"] is None


def test_map_labels_do_not_overlap():
    centres = [(50 + 2.3 * (i % 4), 50 + 2.3 * (i // 4)) for i in range(10)]   # bitişik 10 hücre
    spots = report._label_spots(centres)
    for i, a in enumerate(spots):
        for b in spots[:i]:
            assert abs(a[0] - b[0]) > report.LABEL_W or abs(a[1] - b[1]) > report.LABEL_H


def test_numbers_round_like_the_panel():
    assert report._num("tr", 0.955, 2) == "0,96" and report._num("en", 55.75, 1) == "55.8"
    assert report._num("tr", 283670) == "283.670" and report._num("tr", 1304.1) == "1.304" and report._num("en", 0) == "0"
    assert report._num("tr", None, 2) == "–"


def test_languages_have_same_keys():
    assert report.T["tr"].keys() == report.T["en"].keys()


@pytest.mark.parametrize("lang", ["tr", "en"])
@pytest.mark.parametrize("t", [0.0, 72.0])
def test_render_all_glyphs(data, lang, t, caplog):
    for d in (data, _scenario(data)):
        assert report.render(report.summarize(*d, t), lang).startswith(b"%PDF-")
    assert "missing" not in caplog.text.lower()   # fontta olmayan harf uyarısı


@pytest.fixture
def client(tmp_path, monkeypatch, data):
    (tmp_path / "A").mkdir()
    metas = [data[0], {"name": "F", "hazard": "wildfire", "horizon_h": 72.0}, data[0] | {"name": "B"}]
    (tmp_path / "areas.json").write_text(json.dumps(metas), encoding="utf-8")
    for k, v in zip(("cells", "buildings", "timeline", "simulation"), data[1:], strict=True):
        (tmp_path / "A" / f"{k}.json").write_text(json.dumps(v), encoding="utf-8")
    monkeypatch.setattr(api, "DATA", tmp_path)
    api._areas.cache_clear()
    yield TestClient(api.app)
    api._areas.cache_clear()


def test_endpoint(client):
    r = client.get("/api/areas/A/report.pdf", params={"t": 36, "lang": "en"})
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    assert "72saat_A_T36_en.pdf" in r.headers["content-disposition"] and r.content.startswith(b"%PDF-")


@pytest.mark.parametrize("area,params,code", [
    ("A", {}, 422), ("A", {"t": -1}, 422), ("A", {"t": 73}, 422), ("A", {"t": "nan"}, 422), ("A", {"t": 5, "lang": "de"}, 422),
    ("F", {"t": 5}, 404), ("X", {"t": 5}, 404), ("B", {"t": 5}, 404)])   # yangın, bilinmeyen, dışa aktarılmamış
def test_endpoint_rejects(client, area, params, code):
    assert client.get(f"/api/areas/{area}/report.pdf", params=params).status_code == code


@pytest.mark.skipif(not (PANEL / "areas.json").exists(), reason="panel verisi yok")
def test_times_match_exported_panel_data():
    # hücre katmanındaki saatler ayrı bir hatta (planlayıcı çıktısı) üretilir; aynı olmalı
    for meta in json.loads((PANEL / "areas.json").read_text(encoding="utf-8")):
        if meta["hazard"] != "earthquake":
            continue
        cells = json.loads((PANEL / meta["name"] / "cells.json").read_text(encoding="utf-8"))["cells"]
        plan = json.loads((PANEL / meta["name"] / "timeline.json").read_text(encoding="utf-8"))["optimized"]
        for times, key in zip(report._first_times(plan), ("opt_drone_h", "opt_team_h"), strict=True):
            for i, h in times.items():
                assert cells[i][key] == pytest.approx(h, abs=0.006), (meta["name"], key, i)
