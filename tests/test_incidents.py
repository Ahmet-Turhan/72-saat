import sqlite3
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import incidents, weather

FIRE = {"mode": "drill", "lon": 29.0765, "lat": 36.5735, "started_at": "2026-12-24T17:30:00Z"}
WIND = {"from_deg": 292, "kmh": 20}
ITEM = {"id": "haber", "title": "112'yi ara", "who": "Nöbetçi görevli", "state": "ok"}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(incidents, "DB", tmp_path / "sub" / "t.db")
    return TestClient(api.app)


def test_full_flow_is_kept_in_log(client):
    i = client.post("/api/incidents", json={**FIRE, "wind": WIND}).json()
    assert i["wind"]["source"] == "manual" and i["plan"] is None and not i["closed"]
    url = f"/api/incidents/{i['id']}/log"
    client.post(url, json={"kind": "plan", "items": [ITEM, {**ITEM, "id": "yol", "state": "off"}]})
    client.post(url, json={"kind": "wind", "wind": {"from_deg": 180, "kmh": 30}})
    client.post(url, json={"kind": "plan", "items": [{**ITEM, "who": "Zabıta", "edited": True}]})
    r = client.post(url, json={"kind": "close"}).json()
    assert [e["kind"] for e in r["log"]] == ["open", "plan", "wind", "plan", "close"]
    assert r["wind"]["from_deg"] == 180 and r["plan"]["items"][0]["who"] == "Zabıta" and r["closed"]
    assert r["log"][0]["wind"]["from_deg"] == 292                      # eski değer günlükte kalır
    assert not any(e["identity_verified"] for e in r["log"])
    assert client.get("/api/incidents").json() == [r]                  # yeniden açılınca aynı kayıt
    assert client.post(url, json={"kind": "close"}).status_code == 409


def test_unknown_wind_stays_empty(client):
    assert client.post("/api/incidents", json=FIRE).json()["wind"] is None


@pytest.mark.parametrize("bad", [{"lon": 35.0}, {"mode": "real"}, {"wind": {"from_deg": 400, "kmh": 5}}, {"name": "Ali"},
                                 {"started_at": "2026-12-24T17:30:00"},
                                 {"started_at": (datetime.now(UTC) + timedelta(hours=2)).isoformat()}])
def test_invalid_incident_rejected(client, bad):
    assert client.post("/api/incidents", json={**FIRE, **bad}).status_code == 422
    assert client.get("/api/incidents").json() == []


def test_invalid_entries_rejected(client):
    iid = client.post("/api/incidents", json=FIRE).json()["id"]
    for bad in ({"kind": "plan"}, {"kind": "plan", "items": [{**ITEM, "state": "off"}]}, {"kind": "delete"},
                {"kind": "plan", "items": [{**ITEM, "who": "Ali Veli"}]}, {"kind": "plan", "items": [{**ITEM, "title": "  "}]}):
        assert client.post(f"/api/incidents/{iid}/log", json=bad).status_code == 422
    assert client.post("/api/incidents/999/log", json={"kind": "close"}).status_code == 404


def test_log_cannot_be_changed(client):
    client.post("/api/incidents", json=FIRE)
    with sqlite3.connect(incidents.DB) as con:
        for sql in ("UPDATE log SET role = 'x'", "DELETE FROM log"):
            with pytest.raises(sqlite3.IntegrityError):
                con.execute(sql)


FORECAST = {"provider": "Test", "fetched_at": "2026-12-24T18:30:00+00:00", "hours": [],
            "now": {"from_deg": 134, "kmh": 28.3, "gust_kmh": 47.9, "valid_at": "2026-12-24T18:30:00+00:00"}}


def test_forecast_wind_is_filled_by_server(client, monkeypatch):
    monkeypatch.setattr(weather, "forecast", lambda lon, lat: FORECAST)
    i = client.post("/api/incidents", json={**FIRE, "wind": "forecast"}).json()
    assert i["wind"] == {**FORECAST["now"], "source": "forecast", "provider": "Test"}
    # istemci kendi değerini "tahmin" diye yazamaz
    assert client.post("/api/incidents", json={**FIRE, "wind": {**WIND, "source": "forecast"}}).status_code == 422


def test_forecast_failure_writes_nothing(client, monkeypatch):
    def fail(lon, lat):
        raise weather.WeatherError("offline")
    monkeypatch.setattr(weather, "forecast", fail)
    assert client.post("/api/incidents", json={**FIRE, "wind": "forecast"}).status_code == 503
    assert client.get("/api/incidents").json() == []
    iid = client.post("/api/incidents", json={**FIRE, "wind": WIND}).json()["id"]
    assert client.post(f"/api/incidents/{iid}/log", json={"kind": "wind", "wind": "forecast"}).status_code == 503
    assert client.get(f"/api/incidents/{iid}").json()["wind"]["from_deg"] == 292


SQUARE = [[29.07, 36.57], [29.08, 36.57], [29.08, 36.58], [29.07, 36.58]]


def test_perimeter_and_roads(client):
    iid = client.post("/api/incidents", json=FIRE).json()["id"]
    url = f"/api/incidents/{iid}/log"
    assert client.post(url, json={"kind": "perimeter", "ring": SQUARE}).json()["ring"] == SQUARE
    assert client.post(url, json={"kind": "perimeter", "ring": [SQUARE[0], SQUARE[2], SQUARE[1], SQUARE[3]]}).status_code == 422   # papyon
    assert client.post(url, json={"kind": "perimeter", "ring": SQUARE[:2]}).status_code == 422
    assert client.post(url, json={"kind": "road"}).status_code == 422
    road = {"id": "y1", "at": [29.09, 36.58], "name": "D400", "closed": True}
    assert client.post(url, json={"kind": "road", "road": road}).json()["roads"] == [road]
    r = client.post(url, json={"kind": "road", "road": {**road, "closed": False}}).json()
    assert r["roads"] == [] and [e["kind"] for e in r["log"]] == ["open", "perimeter", "road", "road"]
    assert client.post(url, json={"kind": "perimeter"}).json()["ring"] is None      # sınır kaldırıldı


def test_weather_source_parsing_and_cache(client, monkeypatch):
    calls = []

    class Reply:
        def __init__(self, url, timeout):
            calls.append(url)
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def read(self, *a):
            h = {"time": ["2026-12-24T18:00", "2026-12-24T19:00", "2026-12-24T20:00"], "wind_speed_10m": [5, None, 30.44],
                 "wind_direction_10m": [340, 9, 360], "wind_gusts_10m": [30, 31, None]}
            return incidents.json.dumps({"current": {"time": "2026-12-24T18:30", "wind_speed_10m": 5.1, "wind_direction_10m": 356,
                                                     "wind_gusts_10m": 36.4, "temperature_2m": 18.4}, "hourly": h}).encode()

    monkeypatch.setattr(weather.urllib.request, "urlopen", Reply)
    monkeypatch.setattr(weather, "_cache", {})
    r = client.get("/api/weather", params={"lon": 29.0765, "lat": 36.5735}).json()
    assert r["now"] == {"from_deg": 356, "kmh": 5.1, "gust_kmh": 36.4, "temp_c": 18.4, "humidity": None, "valid_at": "2026-12-24T18:30:00+00:00"}
    assert r["hours"] == [{"from_deg": 0, "kmh": 30.4, "gust_kmh": None, "temp_c": None, "humidity": None, "valid_at": "2026-12-24T20:00:00+00:00"}]   # eksik saat atlanır
    client.get("/api/weather", params={"lon": 29.0765, "lat": 36.5735})
    assert len(calls) == 1 and "29.08" in calls[0] and "29.0765" not in calls[0]
    assert client.get("/api/weather", params={"lon": 10, "lat": 36.5}).status_code == 422


def test_units_and_task_progress_follow_the_last_entry(client):
    url = f"/api/incidents/{client.post('/api/incidents', json=FIRE).json()['id']}/log"
    unit = {"id": "e1", "type": "heli", "owner": "Orman idaresi", "count": 1, "place": "Kayaköy", "task": "hava", "state": "asked"}
    client.post(url, json={"kind": "unit", "unit": unit})
    r = client.post(url, json={"kind": "unit", "unit": {**unit, "state": "enroute"}}).json()
    assert [(u["id"], u["state"]) for u in r["units"]] == [("e1", "enroute")] and r["units"][0]["at"]
    assert [e["unit"]["state"] for e in r["log"] if e["kind"] == "unit"] == ["asked", "enroute"]     # önceki durum günlükte kalır
    done = {"kind": "task", "task": {"id": "haber", "state": "done"}}
    assert client.post(url, json=done).status_code == 409                                             # plan onaylanmadan iş bitmiş sayılmaz
    client.post(url, json={"kind": "plan", "items": [{**ITEM, "who": "Büyükşehir İtfaiyesi"}]})
    assert client.post(url, json=done).json()["progress"]["haber"]["state"] == "done"
    for bad in ({"kind": "unit"}, {"kind": "task"}, {"kind": "unit", "unit": {**unit, "count": 0}}, {"kind": "unit", "unit": {**unit, "owner": "Ali Veli"}}):
        assert client.post(url, json=bad).status_code == 422
