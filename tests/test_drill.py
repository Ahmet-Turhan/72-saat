"""Zamana karşı tatbikat: olaylar zamanında ve bir kez gelir, duraklatınca saat durur, karne doğru sayar."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import drill, incidents, teams

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def game(tmp_path, monkeypatch):
    """Saati elle ilerletilen tatbikat."""
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")

    class Game:
        now = datetime(2026, 12, 26, 9, 0, tzinfo=UTC)
        client = TestClient(api.app)

        def start(self, scenario="deprem"):
            self.teams = self.client.get("/api/teams").json()
            r = self.client.post("/api/incidents/drill", json={"scenario": scenario})
            assert r.status_code == 201
            self.url = f"/api/incidents/{r.json()['id']}"
            return r.json()

        def at(self, secs):
            """Tatbikatın başından (duraklatma yoksa) bu kadar saniye sonrası."""
            self.now = datetime(2026, 12, 26, 9, 0, tzinfo=UTC) + timedelta(seconds=secs)
            return self.client.get(self.url).json()

        def add(self, kind, code=201, **data):
            r = self.client.post(f"{self.url}/log", json={"kind": kind, **data})
            assert r.status_code == code, r.text
            return r.json()

        def send(self, name, place, code=201):
            t = next(t for t in self.teams if t["name"] == name)
            return self.add("unit", code, unit={"id": f"e-{t['id']}-{len(place)}", "type": t["type"], "owner": "Zabıta", "count": 1, "place": place, "state": "ready", "team": t["id"]})

        def ask(self, kind, place):
            return self.add("unit", unit={"id": f"x-{kind}-{len(place)}", "type": kind, "owner": "AFAD", "count": 1, "place": place, "state": "asked"})

    g = Game()
    monkeypatch.setattr(incidents, "_clock", lambda: g.now)
    return g


def rows(i):
    return {r["id"]: r for r in i["drill"]["card"]}


def test_events_come_in_time_and_once(game):
    i = game.start()
    assert (i["hazard"], i["district"], i["quake"]["mag"], i["reports"], i["drill"]["elapsed"], i["drill"]["card"]) == ("earthquake", "Fethiye", 7.3, [], 0, None)
    assert game.at(19)["reports"] == []
    i = game.at(200)                                       # ekran uzun süre sormasa da saatler doğru yazılır
    assert [n["seconds"] for n in i["drill"]["news"]] == [20, 70, 110, 150, 185]
    assert [r["place"] for r in i["reports"]] == ["Çamköy", "Kayaköy", "Babataşı"] and i["shore"]["state"] == "warning" and len(i["roads"]) == 1
    assert {e["role"] for e in i["log"] if e.get("sim")} == {drill.ROLE}
    assert len(game.at(200)["log"]) == len(i["log"])
    assert client_list(game)[0]["log"] == i["log"]
    i = game.at(5000)
    assert i["closed"] and i["drill"]["elapsed"] == drill.TOTAL and i["log"][-1]["at"] == "2026-12-26T09:10:00+00:00"
    game.add("shore", 409, shore="none")


def client_list(game):
    return game.client.get("/api/incidents").json()


def test_pause_stops_the_clock(game):
    game.start()
    game.at(30)
    game.add("drill", drill="pause")
    i = game.at(500)
    assert i["drill"]["paused"] and i["drill"]["elapsed"] == 30 and len(i["drill"]["news"]) == 1
    game.send("Zabıta 1", "Çamköy", 409)                   # duraklatılmışken iş yapılmaz
    game.add("drill", 409, drill="pause")
    game.add("drill", drill="resume")
    assert len(game.at(539)["drill"]["news"]) == 1 and len(game.at(540)["drill"]["news"]) == 2     # 30 + 40 = 70. saniye
    game.add("close")
    assert game.at(900)["drill"]["elapsed"] == 70


def test_teams_move_on_their_own_and_get_free(game):
    game.start()
    game.at(30)
    game.send("Kamyon 1", "Çamköy")
    game.ask("afad", "Çamköy")
    states = lambda s: [u["state"] for u in game.at(s)["units"]]
    assert states(39) == ["ready", "asked"] and states(41) == ["enroute", "asked"] and states(61) == ["enroute", "enroute"]
    near = [e for e in game.at(300)["log"] if e["kind"] == "unit" and e["unit"].get("team")]
    assert [e["unit"]["state"] for e in near] == ["ready", "enroute", "onscene", "done"]
    game.send("Kamyon 1", "Karaçulha")                     # işi biten ekip yeniden gönderilebilir


def test_card_counts_what_was_done(game):
    game.start()
    game.at(40)
    game.send("Kepçe 1", "Çamköy")
    game.ask("afad", "Çamköy")
    game.at(100)
    game.add("plan", items=[{"id": "yangin", "title": "Büyükşehir İtfaiyesi'ne bildir, yangın bildirilen yerler: Babataşı", "who": "Nöbetçi görevli", "state": "ok"}])
    game.at(200)
    game.send("Zabıta 1", "Kayaköy")                       # 70'te geldi, 130 saniye sonra: geç
    game.add("task", task={"id": "yangin", "state": "doing"})
    game.at(240)
    game.send("Kepçe 2", "Karaçulha")                      # AFAD istenmedi: eksik
    game.at(400)
    game.send("Su tankeri 1", "Babataşı")                  # uyarı 360'ta kalktı
    r = rows(game.at(700))
    assert {k: v["state"] for k, v in r.items()} == {"plan": "ok", "d1": "ok", "d2": "late", "d5": "ok", "d6": "miss", "d7": "miss", "d9": "miss", "kiyi": "ok"}
    assert [(p["label"], p["who"], p["seconds"]) for p in r["d1"]["parts"]] == [("Belediye ekibi", "Kepçe 1", 20), ("Dış kurum", "", 20)]
    assert [p["seconds"] for p in r["d5"]["parts"]] == [40, 15]


def test_team_on_the_low_coast_during_the_warning_is_a_mistake(game):
    game.start()
    game.at(200)
    game.send("Su tankeri 1", "Babataşı")
    r = rows(game.at(700))
    assert r["kiyi"]["state"] == "miss" and "Su tankeri 1" in r["kiyi"]["tip"] and r["d5"]["parts"][0]["state"] == "miss"


def test_cancelled_team_does_not_count_and_early_end_is_fair(game):
    game.start("sel")
    i = game.at(30)
    u = game.send("Motopomp 1", "Yanıklar")["units"][0]
    game.add("unit", unit={k: v for k, v in u.items() if k not in ("at", "name")} | {"state": "cancelled"})
    game.at(100)
    game.add("close")
    r = rows(game.at(100))
    assert i["hazard"] == "flood" and {k: v["state"] for k, v in r.items()} == {"plan": "open", "s1": "open", "s2": "open"}   # süre dolmadı: hata sayılmaz


def test_ordinary_incident_has_no_drill_clock(game):
    i = game.client.post("/api/incidents", json={"mode": "drill", "lon": 29.0765, "lat": 36.5735, "started_at": "2026-12-24T17:30:00Z"}).json()
    assert i["drill"] is None
    assert game.client.post(f"/api/incidents/{i['id']}/log", json={"kind": "drill", "drill": "pause"}).status_code == 409


def test_scenarios_fit_the_map_and_the_example_teams():
    info = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))
    low = json.loads((ROOT / "web/src/pilot/kiyi.json").read_text(encoding="utf-8"))["places"]
    places = {p[0]: p for p in info["places"] if p[4] == "Fethiye"}
    assert {n for n, p in places.items() if f"{p[2]},{p[3]}" in low} == drill.COAST
    have = {t for t, *_ in teams.EXAMPLES}
    for s in drill.SCENARIOS.values():
        assert [e.t for e in s.events] == sorted(e.t for e in s.events) and s.events[-1].t + drill.TARGET <= drill.TOTAL
        assert len({e.place for e in s.events if e.place}) == sum(bool(e.place) for e in s.events)     # karne ekibi yerin adından bulur
        for e in s.events:
            if e.kind:
                assert e.kind in incidents.REPORTS[s.hazard] and e.place in places and e.own & have and e.tip
            if e.pid:
                assert e.pid == f"p-{round(places[e.place][2] * 1e5)}-{round(places[e.place][3] * 1e5)}"
