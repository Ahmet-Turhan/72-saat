import sqlite3
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import incidents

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
