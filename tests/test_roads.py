"""Yol erişimi: tek çıkış, kapanan yol, yangın sınırı; rastgele ağlarda bağımsız yöntemle karşılaştırma."""

import random

import pytest

from saat72.api import roads


def net(edges, places, out=0, n=None):
    """edges: (a, b, toprak mı, ad, çizgi) → modülün beklediği ağ."""
    names = ["", *sorted({e[3] for e in edges if e[3]})]
    d = {"osm_date": "x", "nodes": n or 1 + max(max(e[:2]) for e in edges), "out": out, "names": names, "places": places,
         "edges": [[a, b, t, names.index(name or ""), line] for a, b, t, name, line in edges]}
    d["through"] = roads._through(d)
    return d


@pytest.fixture
def use(monkeypatch):
    def put(d):
        monkeypatch.setattr(roads, "network", lambda: d)
        roads.access.cache_clear()
    yield put
    roads.access.cache_clear()


# 0 dışarı; 1-2-3 halka; 3-4 tek yol "Köy yolu"; 4-5 toprak yolla da dışarı
P = {0: (28.0, 37.0), 1: (28.1, 37.0), 2: (28.1, 37.1), 3: (28.2, 37.05), 4: (28.3, 37.05)}
LINE = [(0, 1, 0, "D400"), (0, 2, 0, "D400"), (1, 3, 0, None), (2, 3, 0, None), (3, 4, 0, "Köy yolu"), (4, 1, 1, "Orman yolu")]
NET = net([(a, b, t, n, [P[a], P[b]]) for a, b, t, n in LINE], [["Halka", 28.2, 37.05, [3]], ["Uç", 28.3, 37.05, [4]], ["Yolsuz", 28.9, 37.4, []]])


def test_single_exit_and_dirt_road(use):
    use(NET)
    ring, end, none = roads.access()
    assert (ring["state"], end["state"], none["state"]) == ("ok", "one", "none")
    assert end["road"]["name"] == "Köy yolu" and end["track"] and end["road"]["km"] == pytest.approx(8.9, abs=0.1)


def test_closing_the_road_cuts_the_village(use):
    use(NET)
    ring, end, none = roads.access(((28.25, 37.0501),))
    assert (ring["state"], end["state"], none["state"]) == ("ok", "cut", "none") and end["track"]
    ring, end, _ = roads.access(((28.15, 37.025),))                                # halkanın bir kolu kapanınca kalan yol tek
    assert ring["state"] == end["state"] == "one" and end["road"]["km"] > ring["road"]["km"]
    assert roads.access(((28.25, 37.06),))[1]["state"] == "one"                      # yoldan 1 km uzaktaki nokta hiçbir yolu kapatmaz


def test_fire_boundary_over_the_road_cuts_it(use):
    use(NET)
    box = lambda x0, x1, y0, y1: ((x0, y0), (x1, y0), (x1, y1), (x0, y1))
    assert roads.access((), box(28.24, 28.26, 37.04, 37.06))[1]["state"] == "cut"    # yolun ortasından geçiyor, köşesi içinde değil
    assert roads.access((), box(28.24, 28.26, 37.06, 37.08))[1]["state"] == "one"


def test_both_directions_of_a_divided_road_close_together(use):
    y = 37.0002                                                                     # iki yön arası ~22 m
    use(net([(0, 1, 0, "D400", [(28.0, 37.0), (28.1, 37.0)]), (2, 3, 0, "D400", [(28.0, y), (28.1, y)]), (0, 2, 0, None, [(28.0, 37.0), (28.0, y)]),
             (1, 3, 0, None, [(28.1, 37.0), (28.1, y)])], [["Köy", 28.1, 37.0, [1, 3]]]))
    assert roads.access()[0]["state"] == "ok" and roads.access(((28.05, 37.0),))[0]["state"] == "cut"


def test_matches_maximum_flow_on_random_networks(use):
    nx = pytest.importorskip("networkx")
    rnd = random.Random(72)
    seen = set()
    for _ in range(150):
        n = rnd.randint(6, 25)
        e = [(rnd.randrange(n), rnd.randrange(n)) for _ in range(rnd.randint(n - 2, n + 6))]
        e = [(a, b) for a, b in e if a != b] + [(n - 1, 0)][: rnd.randint(0, 1)]
        town = rnd.sample(range(1, n), rnd.randint(1, 3))
        use(net([(a, b, 0, None, [(28 + a / 100, 37.0), (28 + b / 100, 37.1)]) for a, b in e], [["Köy", 28.0, 37.0, town]], n=n))
        g = nx.DiGraph()
        for a, b in e:
            for u, v in ((a, b), (b, a)):
                g.add_edge(u, v, capacity=g.get_edge_data(u, v, {"capacity": 0})["capacity"] + 1)
        g.add_node(0)
        for v in town:
            g.add_edge("köy", v, capacity=99)
        flow = nx.maximum_flow_value(g, "köy", 0)
        want = {0: "none", 1: "one"}.get(flow, "ok")
        assert roads.access()[0]["state"] == want
        seen.add(want)
    assert seen == {"none", "one", "ok"}


def test_incident_access_endpoint(use, monkeypatch, tmp_path):
    from fastapi.testclient import TestClient

    from saat72.api import incidents
    from saat72.api.app import app
    use(NET)
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    c = TestClient(app)
    iid = c.post("/api/incidents", json={"mode": "drill", "lon": 28.29, "lat": 37.05, "started_at": "2026-08-01T10:00:00+03:00"}).json()["id"]
    state = lambda: {p["name"]: p["state"] for p in c.get(f"/api/incidents/{iid}/access").json()["places"]}
    assert state() == {"Uç": "one"}                                                  # uzaktaki "Yolsuz" bildirilmez
    road = {"id": "y1", "at": [28.25, 37.05], "name": "Köy yolu", "closed": True}
    c.post(f"/api/incidents/{iid}/log", json={"kind": "road", "road": road})
    assert state() == {"Uç": "cut"}
    c.post(f"/api/incidents/{iid}/log", json={"kind": "road", "road": {**road, "closed": False}})
    assert state() == {"Uç": "one"}
    assert c.get("/api/incidents/999/access").status_code == 404
    assert [p["name"] for p in c.get("/api/roads/single").json()["places"]] == ["Uç"]
