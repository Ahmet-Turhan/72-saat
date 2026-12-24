"""Su, itfaiye ve çıkış yolları: en kısa açık yol, kapanma, tehlikeli alandan kaçınma; bağımsız yöntemle karşılaştırma."""

import random
from itertools import pairwise

import pytest

from saat72.api import roads, supply

# 0 dışarı; ana yol 0-1-2, köy yolu 2-3, sokak kestirmesi 1-3 (toprak: 0-3)
P = {0: (28.0, 37.0), 1: (28.1, 37.0), 2: (28.2, 37.0), 3: (28.2, 37.1)}
EDGES = [(0, 1, 0, "D400", 0), (1, 2, 0, "D400", 0), (2, 3, 0, "Köy yolu", 1), (0, 3, 1, "Orman yolu", 2)]


def put(monkeypatch, pos, edges, places=(), water=(), stations=(), towns=()):
    names = ["", *sorted({e[3] for e in edges if e[3]})]
    d = {"osm_date": "x", "nodes": len(pos), "out": 0, "names": names, "places": [list(p) for p in places],
         "edges": [[a, b, t, names.index(n or ""), [pos[a], pos[b]], c] for a, b, t, n, c in edges]}
    d["through"] = roads._through(d)
    monkeypatch.setattr(roads, "network", lambda: d)
    monkeypatch.setattr(supply, "data", lambda: {"osm_date": "x", "water": [list(w) for w in water], "stations": [list(s) for s in stations], "towns": [list(t) for t in towns]})
    for f in (supply._graph, supply._main, supply._open_net, supply.supply, supply.ways_out, roads.access):
        f.cache_clear()
    return d


@pytest.fixture(autouse=True)
def clean():
    yield
    for f in (supply._graph, supply._main, supply._open_net, supply.supply, supply.ways_out, roads.access):
        f.cache_clear()


def length(line):
    return sum(supply._km(a, b) for a, b in pairwise(line))


def test_distance_follows_open_roads(monkeypatch):
    put(monkeypatch, P, EDGES, water=[("lake", "Gölet", 28.05, 37.001, 5000), ("pool", None, 28.15, 37.05, 200)], stations=[("Merkez", 28.0, 37.0, 0)])
    fire = ((28.2, 37.09),)
    r = supply.supply(fire, (), None)
    assert r["approach"]["km"] == 0 and r["approach"]["road"] == "Köy yolu"
    lake, = r["water"]                                                              # havuz araç yoluna 4 km: listede yok
    want = supply._km((28.2, 37.09), P[2]) + supply._km(P[2], (28.05, 37.0))
    assert lake["km"] == pytest.approx(want, abs=0.06) and lake["roads"] == ["Köy yolu", "D400"] and lake["off_m"] == pytest.approx(111, abs=2)
    assert length(lake["line"]) == pytest.approx(want, abs=0.02)
    assert lake["line"][0] == pytest.approx([28.2, 37.09], abs=1e-4) and lake["line"][-1] == pytest.approx([28.05, 37.0], abs=1e-4)
    assert r["stations"][0]["km"] > lake["km"]


def test_closed_road_moves_the_approach_point_and_cuts_the_supply(monkeypatch):
    put(monkeypatch, P, EDGES, water=[("lake", None, 28.05, 37.0, 5000), ("lake", None, 28.2, 37.08, 5000)])
    r = supply.supply(((28.2, 37.09),), ((28.2, 37.05),), None)
    assert r["approach"]["km"] == pytest.approx(10.0, abs=0.1)                       # köy yolu kapalı: en yakın açık nokta kavşak
    assert [w["at"] for w in r["water"]] == [[28.05, 37.0]]                          # kapalı yolun üstündeki göle gidilemez


def test_own_water_points_are_listed_as_manual(monkeypatch):
    put(monkeypatch, P, EDGES)
    w, = supply.supply(((28.2, 37.09),), (), None, (("hydrant", "Okul önü", 28.2, 37.05),))["water"]
    assert w["manual"] and w["name"] == "Okul önü" and w["km"] == pytest.approx(4.5, abs=0.1)


def test_way_out_prefers_the_road_outside_the_danger_area(monkeypatch):
    # köy (3) iki yoldan çıkar: kısa yol (4) rüzgâr alanından, uzun yol (1) dışından geçer; ikisi de batıdaki Kasaba'ya (2) varır
    pos = {0: (27.9, 36.85), 1: (28.06, 36.80), 2: (27.95, 36.85), 3: (28.1, 36.85), 4: (28.075, 36.88)}
    e = [(0, 2, 0, None, 0), (3, 4, 0, "Kısa yol", 1), (4, 2, 0, "Kısa yol", 1), (3, 1, 0, "Uzun yol", 1), (1, 2, 0, "Uzun yol", 1)]
    put(monkeypatch, pos, e, places=[("Köy", 28.1, 36.85, [3])], towns=[("Kasaba", 27.95, 36.85, 5000)])
    fire = ((28.1, 36.845),)
    calm, = supply.ways_out(fire, (), None, None)
    windy, = supply.ways_out(fire, (), None, 330.0)
    assert calm["roads"] == ["Kısa yol"] and windy["roads"] == ["Uzun yol"] and windy["km"] > calm["km"]
    assert windy["to"] == "Kasaba" and windy["line"][0] == pytest.approx([28.1, 36.85], abs=1e-4) and 0 < windy["danger_km"] < windy["km"]
    cut, = supply.ways_out(fire, ((28.08, 36.825), (28.0875, 36.865)), None, 330.0)
    assert cut["to"] is None and cut["km"] is None


def test_way_out_never_leads_downwind(monkeypatch):
    pos = {0: (28.0, 36.7), 1: (28.0, 36.9), 2: (28.0, 37.0)}                       # güneyde Uzak (22 km), kuzeyde Yakın (11 km)
    put(monkeypatch, pos, [(0, 1, 0, "D400", 0), (1, 2, 0, "D400", 0)], places=[("Köy", 28.0, 36.9, [1])], towns=[("Uzak", 28.0, 36.7, 5000), ("Yakın", 28.0, 37.0, 5000)])
    fire = ((28.0, 36.895),)
    assert supply.ways_out(fire, (), None, None)[0]["to"] == "Yakın" and supply.ways_out(fire, (), None, 0.0)[0]["to"] == "Uzak"


def test_wind_area_matches_the_painted_sector():
    a = supply.wind_area(((28.0, 37.0),), 0, 5)
    at = lambda deg, km: supply.wind_area(((28.0, 37.0),), deg, km)
    assert supply._inside(a, (28.0, 37.04)) and not supply._inside(a, (28.0, 36.99)) and not supply._inside(a, (28.0, 37.05))
    assert supply._inside(a, (28.03, 37.03)) and not supply._inside(a, (28.045, 37.03)) and len(at(90, 1)) > 20


def test_shortest_paths_equal_networkx(monkeypatch):
    nx = pytest.importorskip("networkx")
    rnd = random.Random(7)
    checked = 0
    for _ in range(60):
        n = rnd.randint(5, 18)
        pos = {k: (28 + rnd.random() * 0.2, 37 + rnd.random() * 0.2) for k in range(n)}
        e = [(a, b, 0, None, rnd.randint(0, 2)) for a, b in ((rnd.randrange(n), rnd.randrange(n)) for _ in range(2 * n)) if a != b]
        put(monkeypatch, pos, e)
        g = nx.MultiGraph()
        size = supply._graph()[1]
        for i, (a, b, _, _, c) in enumerate(e):
            g.add_edge(a, b, w=size[i] * supply.COST[c])
        i = rnd.randrange(len(e))
        o = rnd.random() * size[i]
        g.add_edge("s", e[i][0], w=o * supply.COST[e[i][4]])
        g.add_edge("s", e[i][1], w=(size[i] - o) * supply.COST[e[i][4]])
        s, want = supply._Search(frozenset(), [(i, o)]), nx.single_source_dijkstra_path_length(g, "s", weight="w")
        assert {v: pytest.approx(c) for v, c in want.items() if v != "s"} == s.cost
        for j in range(len(e)):
            if s.ok(j):
                q = rnd.random() * size[j]
                r = s.route(j, q)
                assert length(r["line"]) == pytest.approx(r["km"], abs=0.08)          # çizgi ile yazılan km aynı yol
                assert r["line"][0] == pytest.approx(supply._cut(i, o, o)[0], abs=2e-5) and r["line"][-1] == pytest.approx(supply._cut(j, q, q)[0], abs=2e-5)
                checked += 1
    assert checked > 500


def test_endpoints(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient

    from saat72.api import incidents
    from saat72.api.app import app
    put(monkeypatch, P, EDGES, places=[("Köy", 28.2, 37.1, [3])], stations=[("Merkez", 28.0, 37.0, 1)], towns=[("Kasaba", 28.0, 37.0, 9000)])
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    c = TestClient(app)
    iid = c.post("/api/incidents", json={"mode": "drill", "lon": 28.2, "lat": 37.095, "started_at": "2026-08-01T10:00:00+03:00", "wind": {"from_deg": 180, "kmh": 20}}).json()["id"]
    r = c.get(f"/api/incidents/{iid}/supply").json()
    assert r["water"] == [] and r["stations"][0]["approx"] and r["ways"][0]["to"] == "Kasaba"
    w = c.post("/api/water", json={"name": "Okul önü", "kind": "hydrant", "lon": 28.2, "lat": 37.05})
    assert w.status_code == 201 and c.get(f"/api/incidents/{iid}/supply").json()["water"][0]["manual"]
    assert c.post("/api/water", json={"name": "x", "kind": "sea", "lon": 28.2, "lat": 37.05}).status_code == 422
    assert c.delete(f"/api/water/{w.json()[0]['id']}").json() == [] and c.delete("/api/water/99").status_code == 404
    assert c.get(f"/api/incidents/{iid}/supply").json()["water"] == []
