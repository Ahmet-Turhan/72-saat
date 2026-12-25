import json
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import incidents, quake

NOW = "2026-12-24T17:30:00Z"
MANUAL = {"lon": 28.9, "lat": 36.4, "mag": 6.2, "depth_km": 12}
BASE = {"hazard": "earthquake", "mode": "drill", "started_at": NOW, "district": "Fethiye"}
SPOT = {"id": "b1", "at": [29.11, 36.62], "place": "Fethiye", "kind": "collapse"}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    monkeypatch.setattr(quake, "_cache", None)
    return TestClient(api.app)


@pytest.fixture
def feeds(monkeypatch):
    """İki kaynağın sahte yanıtı: aynı deprem ikisinde de var, biri yalnız USGS'te."""
    at = lambda s: int(datetime.fromisoformat(s).replace(tzinfo=UTC).timestamp() * 1000)
    feature = lambda i, t, m, x, y, z: {"id": i, "properties": {"time": at(t), "mag": m, "place": "x"}, "geometry": {"coordinates": [x, y, z]}}
    data = {"afad": [{"eventID": "7", "date": "2026-12-21T12:40:36", "magnitude": "5.4", "depth": "13.7", "longitude": "28.9", "latitude": "36.4", "location": "Fethiye Körfezi"}],
            "usgs": {"features": [feature("a", "2026-12-21T12:40:37", 5.31, 29.1, 36.5, 10), feature("b", "2026-12-19T20:43:15", 4.2, 29.2, 36.3, None)]}}
    calls = []

    def get(url):
        name = "afad" if "afad" in url else "usgs"
        calls.append(name)
        if isinstance(data[name], Exception):
            raise data[name]
        return json.loads(json.dumps(data[name]))

    monkeypatch.setattr(quake, "_get", get)
    return data, calls


def test_two_lists_are_merged_and_cached(client, feeds):
    r = client.get("/api/quakes").json()
    assert [(e["provider"], e["mag"], e["depth_km"]) for e in r["events"]] == [("AFAD", 5.4, 13.7), ("USGS", 4.2, None)]
    assert r["events"][0]["at"] == "2026-12-21T12:40:36+00:00" and r["failed"] == []
    client.get("/api/quakes")
    assert len(feeds[1]) == 2


def test_missing_source_is_reported_and_not_cached(client, feeds):
    feeds[0]["afad"] = OSError("down")
    r = client.get("/api/quakes").json()
    assert r["failed"] == ["AFAD"] and len(r["events"]) == 2
    client.get("/api/quakes")
    assert len(feeds[1]) == 4
    feeds[0]["usgs"] = ValueError("bad")
    assert client.get("/api/quakes").status_code == 503                       # boş liste "deprem yok" sanılmasın


def test_listed_quake_values_come_from_the_source(client, feeds):
    i = client.post("/api/incidents", json={**BASE, "quake": {"event": "afad-7"}}).json()
    assert (i["lon"], i["lat"], i["quake"]["mag"], i["quake"]["source"], i["district"]) == (28.9, 36.4, 5.4, "AFAD", "Fethiye")
    assert client.post("/api/incidents", json={**BASE, "quake": {"event": "afad-404"}}).status_code == 503
    assert client.post("/api/incidents", json={**BASE, "quake": {"event": "afad-7", "mag": 8}}).status_code == 422


def test_historic_drill_needs_no_network(client, monkeypatch):
    monkeypatch.setattr(quake, "_get", lambda url: pytest.fail("network"))
    i = client.post("/api/incidents", json={**BASE, "quake": {"event": "senaryo-1957"}}).json()
    assert i["quake"]["mag"] == 7.3 and i["quake"]["source"] == "ISC-GEM" and i["wind"] is None


@pytest.mark.parametrize("bad", [{"quake": None}, {"quake": {**MANUAL, "mag": 12}}, {"quake": {**MANUAL, "lon": 40}}, {"lon": 29.0, "lat": 36.5}, {"mode": "real"},
                                 {"wind": {"from_deg": 1, "kmh": 5}}, {"hazard": "wildfire"}, {"hazard": "wildfire", "lon": 29.0, "lat": 36.5}])
def test_invalid_quakes_rejected(client, bad):
    assert client.post("/api/incidents", json={**BASE, "quake": MANUAL, **bad}).status_code == 422
    assert client.get("/api/incidents").json() == []


def test_corrected_centre_moves_the_incident_and_keeps_the_first_value(client):
    i = client.post("/api/incidents", json={**BASE, "quake": MANUAL}).json()
    r = client.post(f"/api/incidents/{i['id']}/log", json={"kind": "quake", "quake": {**MANUAL, "lon": 28.5, "mag": 6.6, "depth_km": None}}).json()
    assert (r["lon"], r["quake"]["mag"], r["quake"]["depth_km"]) == (28.5, 6.6, None)
    assert r["log"][0]["quake"]["mag"] == 6.2 and client.get(f"/api/incidents/{i['id']}").json() == r


def test_quake_can_start_before_its_size_is_known(client):
    at = {"lon": 29.11, "lat": 36.62}
    i = client.post("/api/incidents", json={**BASE, **at}).json()
    assert (i["quake"], i["lon"], i["district"]) == (None, 29.11, "Fethiye")
    r = client.post(f"/api/incidents/{i['id']}/log", json={"kind": "report", "report": SPOT}).json()
    assert r["quake"] is None and len(r["reports"]) == 1
    r = client.post(f"/api/incidents/{i['id']}/log", json={"kind": "quake", "quake": MANUAL}).json()
    assert (r["quake"]["mag"], r["lon"], len(r["reports"])) == (6.2, 28.9, 1)      # değerler gelince merkez taşınır, bildirim durur
    for bad in ({**BASE, "lon": 29.11}, {**BASE, **at, "district": None}, {**BASE, **at, "wind": {"from_deg": 1, "kmh": 5}}, {**BASE, **at, "quake": MANUAL}):
        assert client.post("/api/incidents", json=bad).status_code == 422


def test_tsunami_warning_is_kept_with_its_time_and_only_for_earthquakes(client):
    i = client.post("/api/incidents", json={**BASE, "lon": 29.11, "lat": 36.62}).json()
    url = f"/api/incidents/{i['id']}/log"
    assert i["shore"] is None
    r = client.post(url, json={"kind": "shore", "shore": "warning"}).json()
    assert r["shore"] == {"state": "warning", "at": r["log"][-1]["at"]}
    r = client.post(url, json={"kind": "shore", "shore": "none"}).json()
    assert r["shore"]["state"] == "none" and [e.get("shore") for e in r["log"]] == [None, "warning", "none"]
    assert client.post(url, json={"kind": "shore"}).status_code == client.post(url, json={"kind": "shore", "shore": "20 dakika"}).status_code == 422
    fire = client.post("/api/incidents", json={"mode": "drill", "lon": 29.1, "lat": 36.6, "started_at": NOW}).json()["id"]
    assert client.post(f"/api/incidents/{fire}/log", json={"kind": "shore", "shore": "warning"}).status_code == 409


def test_last_report_counts_and_all_stay_in_the_log(client):
    url = f"/api/incidents/{client.post('/api/incidents', json={**BASE, 'quake': MANUAL}).json()['id']}/log"
    client.post(url, json={"kind": "report", "report": SPOT})
    client.post(url, json={"kind": "report", "report": {**SPOT, "id": "p-1-2", "kind": "unreached"}})
    r = client.post(url, json={"kind": "report", "report": {**SPOT, "id": "p-1-2", "kind": "ok"}}).json()
    assert {x["id"]: x["kind"] for x in r["reports"]} == {"b1": "collapse", "p-1-2": "ok"}
    assert [x["at"] for x in r["reports"]] == [SPOT["at"]] * 2                 # konum, kaydın saatiyle ezilmesin
    r = client.post(url, json={"kind": "report", "report": {**SPOT, "open": False}}).json()
    assert [x["id"] for x in r["reports"]] == ["p-1-2"] and sum(e["kind"] == "report" for e in r["log"]) == 4
    assert client.post(url, json={"kind": "report"}).status_code == 422


def test_entries_of_the_other_hazard_are_refused(client):
    shaken = client.post("/api/incidents", json={**BASE, "quake": MANUAL}).json()["id"]
    fire = client.post("/api/incidents", json={"mode": "drill", "lon": 29.1, "lat": 36.6, "started_at": NOW, "parent": shaken}).json()
    assert fire["parent"] == shaken and fire["reports"] == [] and fire["quake"] is None
    assert client.post(f"/api/incidents/{shaken}/log", json={"kind": "wind", "wind": {"from_deg": 1, "kmh": 5}}).status_code == 409
    assert client.post(f"/api/incidents/{fire['id']}/log", json={"kind": "report", "report": SPOT}).status_code == 409
    assert client.post("/api/incidents", json={"mode": "drill", "lon": 29.1, "lat": 36.6, "started_at": NOW, "parent": 999}).status_code == 404


def test_road_state_covers_the_whole_province(client):
    i = client.post("/api/incidents", json={**BASE, "quake": {**MANUAL, "lon": 26.0, "lat": 35.0}}).json()   # merkez il dışında
    places = client.get(f"/api/incidents/{i['id']}/access").json()["places"]
    assert sum(p["state"] == "one" for p in places) > 100


def test_assembly_areas_are_added_and_only_marked_as_removed(client):
    a = client.post("/api/assembly", json={"name": "  Meydan ", "lon": 29.11, "lat": 36.62}).json()
    assert [x["name"] for x in a] == ["Meydan"]
    assert client.delete(f"/api/assembly/{a[0]['id']}").json() == [] and client.delete(f"/api/assembly/{a[0]['id']}").status_code == 404
    assert client.post("/api/assembly", json={"name": "x", "lon": 35, "lat": 36.62}).status_code == 422
