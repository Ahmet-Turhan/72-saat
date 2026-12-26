"""Kayıtlı ekipler: örnekler bir kez gelir, aynı ekip iki işe verilemez, kapanan olay ekibi serbest bırakır."""

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import incidents, teams

FIRE = {"mode": "drill", "lon": 29.0765, "lat": 36.5735, "started_at": "2026-12-24T17:30:00Z"}
NEW = {"type": "tanker", "name": "Tanker A", "place": "Eldirek", "lon": 29.2, "lat": 36.68}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    return TestClient(api.app)


def fire(client):
    return f"/api/incidents/{client.post('/api/incidents', json=FIRE).json()['id']}/log"


def unit(team, uid="e-1", state="ready", **more):
    return {"kind": "unit", "unit": {"id": uid, "type": "patrol", "owner": "Zabıta", "count": 1, "place": "Kayaköy", "state": state, "team": team, **more}}


def test_examples_come_once(client):
    first = client.get("/api/teams").json()
    assert len(first) == len(teams.EXAMPLES) and all(t["example"] for t in first)
    assert client.get("/api/teams").json() == first
    assert client.delete("/api/teams/examples").json() == []
    assert client.get("/api/teams").json() == []                       # kaldırılan örnek geri gelmez


def test_edit_makes_a_team_real(client):
    t = client.get("/api/teams").json()[0]
    body = {k: t[k] for k in ("type", "place", "lon", "lat")}
    after = client.put(f"/api/teams/{t['id']}", json={**body, "name": "Merkez zabıta"}).json()
    assert after[0]["name"] == "Merkez zabıta" and not after[0]["example"] and after[1]["example"]
    assert client.put(f"/api/teams/{t['id']}", json={**body, "name": "zabıta 2"}).status_code == 409
    assert client.post("/api/teams", json=NEW).json()[-1]["name"] == "Tanker A"
    assert client.post("/api/teams", json={**NEW, "type": "heli", "name": "x"}).status_code == 422   # dış kurumun aracı kaydedilemez
    assert client.put("/api/teams/999", json={**NEW, "name": "y"}).status_code == 404


def test_team_works_on_one_job_at_a_time(client):
    team = client.get("/api/teams").json()[0]["id"]
    a, b = fire(client), fire(client)
    r = client.post(a, json=unit(team, name="uydurma ad"))
    assert r.status_code == 201 and r.json()["units"][0]["name"] == "Zabıta 1"      # adı sunucu yazar
    assert client.post(a, json=unit(team, "e-2")).status_code == 409
    assert client.post(b, json=unit(team)).status_code == 409
    assert client.delete(f"/api/teams/{team}").status_code == 409                   # görevdeki ekip kaldırılamaz
    assert client.post(a, json=unit(team, state="enroute")).status_code == 201      # kendi kaydı ilerler
    client.post(a, json=unit(team, state="done"))
    assert client.post(b, json=unit(team)).status_code == 201


def test_closed_incident_frees_its_teams(client):
    team = client.get("/api/teams").json()[0]["id"]
    a, b = fire(client), fire(client)
    client.post(a, json=unit(team))
    client.post(a, json={"kind": "close"})
    assert client.post(b, json=unit(team)).status_code == 201


def test_wrong_team_records_are_rejected(client):
    team = client.get("/api/teams").json()[0]["id"]
    a = fire(client)
    assert client.post(a, json=unit(999)).status_code == 409
    assert client.post(a, json=unit(team, type="tanker")).status_code == 409        # zabıta tanker olarak yazılamaz
    assert client.post(a, json=unit(team, count=2)).status_code == 422
    assert client.post(a, json=unit(None)).json()["units"][0]["name"] is None       # listede olmayan araç eskisi gibi yazılır


def test_removed_examples_keep_teams_on_duty(client):
    team = client.get("/api/teams").json()[0]["id"]
    client.post(fire(client), json=unit(team))
    assert [t["id"] for t in client.delete("/api/teams/examples").json()] == [team]
