"""Belediye birimleri: iş müdürlüğe iletilir, birim yanıtlar; hazır ekip sayısı bildirilmediyse boştur."""

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import depts, drill, incidents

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
    assert client.put("/api/depts", json={"name": "Zabıta", "ready": None}).json()[0]["ready"] is None   # yeniden "bilinmiyor" yapılabilir
    assert client.put("/api/depts", json={"name": "AFAD", "ready": 1}).status_code == 422    # dış kurumun sayısı tutulmaz
    assert client.put("/api/depts", json={"name": "Zabıta", "note": "Ara: 0532 123 45 67"}).status_code == 422


def test_department_tells_its_full_state(client):
    put = lambda code=200, **d: (r := client.put("/api/depts", json={"name": "Fen İşleri", **d}), pytest.fail(r.text) if r.status_code != code else None)[0]
    full = {"ready": 3, "staff": 14, "leave": "half", "base": "Şantiye", "stock": {"loader": 2, "pump": 4}, "lacks": ["fuel"], "note": "Bir kepçe tamirde"}
    d = put(**full).json()[1]
    assert {k: d[k] for k in full} == full and d["at"]
    d = put(ready=2).json()[1]                                                               # masa yalnız ekip sayısını düzeltirse kalanı silinmez
    assert (d["ready"], d["staff"], d["stock"], d["note"]) == (2, 14, full["stock"], full["note"])
    assert put(stock={}, lacks=[], leave=None).json()[1]["stock"] == {}
    for bad in ({"stock": {"kötü anahtar": 1}}, {"stock": {"pump": -1}}, {"lacks": ["pizza"]}, {"leave": "10 dakika"}, {"staff": 1000}, {"base": "Ara 0532 123 45 67"}):
        put(422, **bad)


def test_old_file_gets_the_new_column(client):
    with incidents._db() as con:
        con.execute("CREATE TABLE dept (name TEXT PRIMARY KEY, ready INTEGER, note TEXT, at TEXT NOT NULL)")
        con.execute("INSERT INTO dept VALUES ('Zabıta', 4, 'eski', '2026-12-25T10:00:00+00:00')")
    d = client.get("/api/depts").json()[0]
    assert (d["ready"], d["note"], d["staff"], d["stock"]) == (4, "eski", None, {})


def test_job_is_told_accepted_and_answered(client):
    url = f"/api/incidents/{client.post('/api/incidents', json=FIRE).json()['id']}/log"
    add = lambda **u: client.post(url, json={"kind": "unit", "unit": {**JOB, **u}})
    assert add(team=5, name="uydurma ad").json()["units"][0]["name"] is None                 # eski alanlar istemciden alınmaz
    u = add(state="ready", count=2, reply="İki ekip çıkıyor").json()["units"][0]
    assert (u["state"], u["count"], u["reply"], u["note"]) == ("ready", 2, "İki ekip çıkıyor", JOB["note"])
    u = add(state="ready", people=6, gear="Bir pikap, bariyer", leave="half").json()["units"][0]
    assert (u["people"], u["gear"], u["leave"], u["result"]) == (6, "Bir pikap, bariyer", "half", None)
    assert add(state="ready", leave="17:30").status_code == 422
    assert add(state="asked").status_code == 409                                             # kabul edilen iş geri "iletildi" olmaz
    assert add(id="e-2").status_code == 201                                                  # birim birden çok işi yürütebilir
    r = add(id="e-2", state="cancelled", reply="Boşta ekip yok")
    assert r.json()["units"][1]["reply"] == "Boşta ekip yok"


def test_screen_and_server_agree_on_the_departments():
    ts = (Path(__file__).resolve().parents[1] / "web/src/pilot/units.ts").read_text(encoding="utf8")
    block = ts[ts.index("export const STOCK"):].split("\n};")[0]
    for name, items in re.findall(r'^  "([^"]+)": \[(.*)\],$', block, re.MULTILINE):                   # her birimin sorulan araçları sunucuda yazılabilir
        depts.Ready(name=name, stock={k: 1 for k in re.findall(r'\["([^"]+)", "', items)})
    assert set(re.findall(r'^  "([^"]+)": \[', block, re.MULTILINE)) == set(incidents.DEPTS)
    rows = re.findall(r'\{ key: "(\w+)", label: "[^"]+", owner: "([^"]+)"(, ext: true)?', ts)
    assert {k for k, _, ext in rows if not ext} == drill.MUNICIPAL
    assert {o for _, o, ext in rows if not ext} == set(incidents.DEPTS)
    owners = json.dumps(incidents.get_args(incidents.Owner), ensure_ascii=False)
    assert all(o in owners for _, o, _ in rows)
