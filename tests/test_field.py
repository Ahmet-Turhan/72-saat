"""Saha ekranı: ekip kendi durumunu yazar, destek ister; masa ile saha çakışınca iş geriye gitmez."""

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import incidents

FLOOD = {"hazard": "flood", "mode": "drill", "lon": 29.12, "lat": 36.62, "started_at": "2026-12-24T17:30:00Z", "district": "Fethiye"}


@pytest.fixture
def desk(tmp_path, monkeypatch):
    """Açık bir sel olayı ve görevdeki Zabıta 1."""
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    client = TestClient(api.app)
    team = client.get("/api/teams").json()[0]
    url = f"/api/incidents/{client.post('/api/incidents', json=FLOOD).json()['id']}/log"
    unit = {"id": "e-1", "type": team["type"], "owner": "Zabıta", "count": 1, "place": "Kayaköy", "state": "ready", "team": team["id"]}

    def add(kind, code=201, **data):
        r = client.post(url, json={"kind": kind, **data})
        assert r.status_code == code, r.text
        return r.json()

    add("unit", unit=unit)
    return add, unit


def test_team_moves_forward_only(desk):
    add, unit = desk
    i = add("unit", unit={**unit, "state": "enroute"}, role="Zabıta")
    assert (i["units"][0]["state"], i["log"][-1]["role"], i["log"][-1]["identity_verified"]) == ("enroute", "Zabıta", False)
    add("unit", 409, unit={**unit, "state": "ready"})
    add("unit", unit={**unit, "state": "enroute"})                  # aynı adımın yinelenmesi sorun değil (bağlantı kopunca yeniden gönderilir)
    add("unit", unit={**unit, "state": "cancelled"})
    add("unit", 409, unit={**unit, "state": "onscene"})             # masanın geri çektiği görev sahadan sürdürülemez


def test_help_is_asked_and_withdrawn(desk):
    add, unit = desk
    assert [(h["id"], h["need"]) for h in add("help", help={"id": "e-1", "need": "medical"}, role="Zabıta")["help"]] == [("e-1", "medical")]
    assert [h["need"] for h in add("help", help={"id": "e-1", "need": "blocked"})["help"]] == ["blocked"]
    assert add("help", help={"id": "e-1", "need": "blocked", "open": False})["help"] == []
    add("help", 409, help={"id": "yok", "need": "people"})
    add("help", 422, help={"id": "e-1", "need": "pizza"})
    add("help", 422)
    add("unit", unit={**unit, "state": "done"})
    add("help", 409, help={"id": "e-1", "need": "people"})


def test_headman_reports_the_settlement(desk):
    add, _ = desk
    r = {"id": "p-2908746-3657813", "at": [29.08746, 36.57813], "place": "Kayaköy", "kind": "ok"}
    i = add("report", report=r, role="Muhtar")
    assert i["reports"][0]["kind"] == "ok" and i["log"][-1]["role"] == "Muhtar"
