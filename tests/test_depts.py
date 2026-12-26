"""Belediye birimleri: iş müdürlüğe iletilir, birim yanıtlar; hazır ekip sayısı bildirilmediyse boştur."""

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import drill, incidents

FIRE = {"mode": "drill", "lon": 29.0765, "lat": 36.5735, "started_at": "2026-12-24T17:30:00Z"}
JOB = {"id": "e-1", "type": "patrol", "owner": "Zabıta", "count": 1, "place": "Kayaköy", "state": "asked", "note": "Ana caddeyi iki yönden kapatın"}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    return TestClient(api.app)


def test_ready_teams_are_unknown_until_told(client):
    first = client.get("/api/depts").json()
    assert [d["name"] for d in first] == list(incidents.DEPTS) and all(d["ready"] is None for d in first)
    after = client.put("/api/depts", json={"name": "Zabıta", "ready": 3, "note": "Biri Göcek'te"}).json()
    assert (after[0]["ready"], after[0]["note"], after[1]["ready"]) == (3, "Biri Göcek'te", None)
    assert client.put("/api/depts", json={"name": "Zabıta"}).json()[0]["ready"] is None      # yeniden "bilinmiyor" yapılabilir
    assert client.put("/api/depts", json={"name": "AFAD", "ready": 1}).status_code == 422    # dış kurumun sayısı tutulmaz
    assert client.put("/api/depts", json={"name": "Zabıta", "note": "Ara: 0532 123 45 67"}).status_code == 422


def test_job_is_told_accepted_and_answered(client):
    url = f"/api/incidents/{client.post('/api/incidents', json=FIRE).json()['id']}/log"
    add = lambda **u: client.post(url, json={"kind": "unit", "unit": {**JOB, **u}})
    assert add(team=5, name="uydurma ad").json()["units"][0]["name"] is None                 # eski alanlar istemciden alınmaz
    u = add(state="ready", count=2, reply="İki ekip çıkıyor").json()["units"][0]
    assert (u["state"], u["count"], u["reply"], u["note"]) == ("ready", 2, "İki ekip çıkıyor", JOB["note"])
    assert add(state="asked").status_code == 409                                             # kabul edilen iş geri "iletildi" olmaz
    assert add(id="e-2").status_code == 201                                                  # birim birden çok işi yürütebilir
    r = add(id="e-2", state="cancelled", reply="Boşta ekip yok")
    assert r.json()["units"][1]["reply"] == "Boşta ekip yok"


def test_screen_and_server_agree_on_the_departments():
    ts = (Path(__file__).resolve().parents[1] / "web/src/pilot/units.ts").read_text(encoding="utf8")
    rows = re.findall(r'\{ key: "(\w+)", label: "[^"]+", owner: "([^"]+)"(, ext: true)?', ts)
    assert {k for k, _, ext in rows if not ext} == drill.MUNICIPAL
    assert {o for _, o, ext in rows if not ext} == set(incidents.DEPTS)
    owners = json.dumps(incidents.get_args(incidents.Owner), ensure_ascii=False)
    assert all(o in owners for _, o, _ in rows)
