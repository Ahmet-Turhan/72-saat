import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import incidents, weather

ROOT = Path(__file__).resolve().parents[1]
BASE = {"hazard": "flood", "mode": "drill", "started_at": "2026-12-24T17:30:00Z", "district": "Fethiye", "lon": 29.11, "lat": 36.62}
WET = {"id": "b1", "at": [29.12, 36.64], "place": "Çiftlik", "kind": "flooded"}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    monkeypatch.setattr(weather, "_cache", {})
    return TestClient(api.app)


def _log(client, iid, **entry):
    return client.post(f"/api/incidents/{iid}/log", json=entry)


def test_flood_desk_keeps_reports_by_kind(client):
    i = client.post("/api/incidents", json=BASE).json()
    assert (i["hazard"], i["district"], i["quake"], i["wind"]) == ("flood", "Fethiye", None, None)
    assert _log(client, i["id"], kind="report", report={**WET, "open": True}).status_code == 201
    now = _log(client, i["id"], kind="report", report={**WET, "id": "b2", "kind": "trapped", "open": True}).json()
    assert [(r["kind"], r["at"]) for r in now["reports"]] == [("flooded", WET["at"]), ("trapped", WET["at"])]


@pytest.mark.parametrize("change", [{"district": None}, {"lon": None}, {"wind": "forecast"}, {"quake": {"lon": 28.9, "lat": 36.4, "mag": 6}}, {"mode": "real"}])
def test_invalid_floods_rejected(client, change):
    assert client.post("/api/incidents", json={**BASE, **change}).status_code == 422


def test_entries_of_other_hazards_are_refused(client):
    iid = client.post("/api/incidents", json=BASE).json()["id"]
    assert _log(client, iid, kind="report", report={**WET, "kind": "collapse", "open": True}).status_code >= 400
    assert _log(client, iid, kind="wind", wind={"from_deg": 90, "kmh": 10}).status_code >= 400
    quake = client.post("/api/incidents", json={"hazard": "earthquake", "mode": "drill", "started_at": BASE["started_at"], "district": "Fethiye",
                                               "quake": {"lon": 28.9, "lat": 36.4, "mag": 6}}).json()["id"]
    assert _log(client, quake, kind="report", report={**WET, "open": True}).status_code >= 400


def test_drawn_flood_area_is_kept_and_checked(client):
    iid = client.post("/api/incidents", json=BASE).json()["id"]
    ring = [[29.11, 36.64], [29.12, 36.64], [29.12, 36.65], [29.11, 36.65]]
    now = _log(client, iid, kind="report", report={**WET, "ring": ring, "open": True})
    assert now.status_code == 201 and now.json()["reports"][0]["ring"] == ring
    bow = [ring[0], ring[2], ring[1], ring[3]]                           # kendini kesen çizgi
    assert _log(client, iid, kind="report", report={**WET, "ring": bow, "open": True}).status_code == 422
    assert _log(client, iid, kind="report", report={**WET, "kind": "trapped", "ring": ring, "open": True}).status_code == 422


def test_road_state_covers_the_whole_province(client):
    iid = client.post("/api/incidents", json=BASE).json()["id"]
    places = client.get(f"/api/incidents/{iid}/access").json()["places"]
    assert sum(p["state"] == "one" for p in places) > 100


def _series(mm):
    return {"hourly": {"time": [f"2026-12-{24 + k // 24:02d}T{k % 24:02d}:00" for k in range(len(mm))], "precipitation": mm}}


def test_rain_is_not_served_when_hours_are_missing(client, monkeypatch):
    import io
    body = _series([1.0] * 48)
    monkeypatch.setattr(weather.urllib.request, "urlopen", lambda *a, **k: io.BytesIO(json.dumps(body).encode()))
    r = client.get("/api/weather/rain", params={"lon": 29.11, "lat": 36.62}).json()
    assert len(r["hours"]) == 48 and r["fetched_at"]
    weather._cache.clear()
    body["hourly"]["precipitation"][5] = None                            # eksik saat sıfır sayılmaz
    assert client.get("/api/weather/rain", params={"lon": 29.11, "lat": 36.62}).status_code == 503


def test_flood_records_have_a_source_and_a_place():
    records = json.loads((ROOT / "web/src/pilot/sel.json").read_text(encoding="utf-8"))
    places = {(p[2], p[3]) for p in json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))["places"]}
    low = json.loads((ROOT / "web/src/pilot/alcak.json").read_text(encoding="utf-8"))
    assert low and {tuple(map(float, k.split(","))) for k in low} <= places      # harita yeniden üretilince anahtarlar kaymasın
    assert records and all(r["source"] and tuple(r["at"]) in places for r in records)
