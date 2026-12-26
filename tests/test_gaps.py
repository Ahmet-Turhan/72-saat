"""Hazırlık ekranı: eksiklerin durumu saklanır; "bu yol kapanırsa" denemesi hiçbir kayıt bırakmaz."""

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import incidents

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    return TestClient(api.app)


def test_gap_state_is_kept_and_can_be_changed(client):
    assert client.get("/api/gaps").json() == []
    client.put("/api/gaps", json={"key": "uzak-alan", "state": "plan", "note": "Mart ayında yer bakılacak"})
    r = client.put("/api/gaps", json={"key": "uzak-alan", "state": "done"}).json()
    assert [(g["key"], g["state"], g["note"]) for g in r] == [("uzak-alan", "done", None)]
    assert client.put("/api/gaps", json={"key": "uzak-alan", "state": "belki"}).status_code == 422


def test_closing_a_road_on_trial_shows_who_is_cut_off(client):
    faralya = next(p for p in client.get("/api/roads/single").json()["places"] if p["name"] == "Faralya")
    line = faralya["road"]["lines"][0]
    lon, lat = line[len(line) // 2]
    r = client.get(f"/api/roads/try?at={lon},{lat}").json()
    assert "Faralya" in [p["name"] for p in r["cut"]]
    assert client.get("/api/incidents").json() == []
    assert client.get("/api/roads/try?at=30,40").json() == {"cut": [], "one": []}          # yakınında yol yok
    assert client.get("/api/roads/try?at=bozuk").status_code == 422
    assert client.get("/api/roads/try").status_code == 422


def test_extra_layers_are_inside_the_province_and_not_thin():
    places = json.loads((ROOT / "web/public/pilot/yerler.json").read_text(encoding="utf-8"))
    assert set(places) == {"pharmacy", "fuel", "police", "harbour", "market", "camp", "bridge", "heli"}
    assert all(len(v) >= 40 and all(27.1 < x[1] < 29.9 and 36.2 < x[2] < 37.7 for x in v) for v in places.values())


def test_helicopter_places_cover_every_district_and_mark_known_landings():
    places = json.loads((ROOT / "web/public/pilot/yerler.json").read_text(encoding="utf-8"))["heli"]
    names = {x[0]: x[3:] for x in places}
    assert names["Fethiye Devlet Hastanesi pisti"] == [] and names["Fethiye Şehir Stadı, helikopter indi"] == [1]
    assert sum("helikopter indi" in n for n in names) == 6
    assert not any(abs(x[1] - 28.388) < 0.01 and abs(x[2] - 36.83) < 0.01 for x in places)       # askerî pistler gösterilmez
    info = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))
    near = {min(info["places"], key=lambda p: (p[2] - x[1]) ** 2 + (p[3] - x[2]) ** 2)[4] for x in places}
    assert near >= {d["name"] for d in info["districts"]}


def test_place_cards_match_the_layers_and_hold_no_mobile_numbers():
    more, places = (json.loads((ROOT / f"web/public/pilot/{n}.json").read_text(encoding="utf-8")) for n in ("bilgi", "yerler"))
    places |= json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))["facilities"]
    for key, cards in more.items():
        assert set(cards) <= {f"{x[1]:.5f}".rstrip("0").rstrip(".") + "," + f"{x[2]:.5f}".rstrip("0").rstrip(".") for x in places[key]}
        assert all(re.fullmatch(r"444 \d\d \d\d|0([234]\d\d|850) \d{3} \d\d \d\d", c["t"]) for c in cards.values() if "t" in c)
    assert sum("t" in c for c in more["pharmacy"].values()) > 100
    assert "14 Ekim 2026: hasta indirildi" in more["heli"]["29.12132,36.62547"]["f"]
    assert not any("Jandarma" in f for c in more["heli"].values() for f in c.get("f", []))
