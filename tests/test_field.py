"""Saha ekranı: birim işin durumunu yazar, destek ister; muhtar mahallesini anlatır, masa yanıtlar."""

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import incidents

FLOOD = {"hazard": "flood", "mode": "drill", "lon": 29.12, "lat": 36.62, "started_at": "2026-12-24T17:30:00Z", "district": "Fethiye"}


@pytest.fixture
def desk(tmp_path, monkeypatch):
    """Açık bir sel olayı ve Zabıta'nın kabul ettiği iş."""
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    client = TestClient(api.app)
    url = f"/api/incidents/{client.post('/api/incidents', json=FLOOD).json()['id']}/log"
    unit = {"id": "e-1", "type": "patrol", "owner": "Zabıta", "count": 1, "place": "Kayaköy", "state": "ready"}

    def add(kind, code=201, **data):
        r = client.post(url, json={"kind": kind, **data})
        assert r.status_code == code, r.text
        return r.json()

    add("unit", unit=unit)
    return add, unit


def test_job_moves_forward_only(desk):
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


def test_details_of_a_report_and_the_answer_of_the_desk(desk):
    add, _ = desk
    r = {"id": "f-trapped-1", "at": [29.09, 36.58], "place": "Kayaköy", "kind": "trapped", "count": 4, "people": "yes", "note": "İki çocuk var, çatıda bekliyorlar"}
    got = add("report", report=r, role="Muhtar")["reports"][0]
    assert (got["count"], got["people"], got["note"], got["role"], got["seen"], got["answer"]) == (4, "yes", r["note"], "Muhtar", None, None)
    got = add("seen", seen={"id": r["id"], "note": "Ekip yolda"})["reports"][0]
    assert got["seen"] and got["answer"]["note"] == "Ekip yolda"
    got = add("report", report={**r, "count": 6}, role="Muhtar")["reports"][0]
    assert got["seen"] is None and got["answer"]["note"] == "Ekip yolda"                   # değişen bildirime masa yeniden bakar, eski yanıt silinmez
    assert add("report", report={**r, "open": False}, role="Muhtar")["reports"] == []
    add("seen", 409, seen={"id": r["id"]})
    add("report", 422, report={**r, "note": "Beni arayın 0 (532) 123 45 67"})
    add("report", 422, report={**r, "count": 0})


def test_state_of_the_neighbourhood(desk):
    add, _ = desk
    h = {"id": "h-2908746-3657813", "at": [29.08746, 36.57813], "place": "Kayaköy", "water": "bad", "power": "ok", "needs": ["shelter", "medical"], "note": "Köprünün ayağı oyuldu"}
    got = add("hood", hood=h, role="Muhtar")["hoods"][0]
    assert (got["water"], got["road"], got["needs"], got["role"], got["seen"]) == ("bad", None, ["shelter", "medical"], "Muhtar", None)
    assert add("seen", seen={"id": h["id"]})["hoods"][0]["seen"]
    assert len(add("hood", hood={**h, "water": "ok", "needs": []}, role="Muhtar")["hoods"]) == 1
    add("hood", 422, hood={**h, "needs": ["pizza"]})
    assert add("hood", hood={**h, "road": "bad", "road_at": [29.09, 36.58]}, role="Muhtar")["hoods"][0]["road_at"] == [29.09, 36.58]
    add("hood", 422, hood={**h, "road": "ok", "road_at": [29.09, 36.58]})
    add("hood", 422)


def test_headman_answer_means_the_place_was_reached(desk):
    add, _ = desk
    r = {"id": "p-1-2", "at": [29.09, 36.58], "place": "Kayaköy", "kind": "unreached"}
    assert len(add("report", report=r)["reports"]) == 1
    kinds = [x["kind"] for x in add("report", report={**r, "id": "f-mtrapped-1-2", "kind": "trapped"}, role="Muhtar")["reports"]]
    assert kinds == ["trapped"]
    assert len(add("report", report=r)["reports"]) == 2                                    # masa sonradan yine ulaşamadıysa geri gelir
