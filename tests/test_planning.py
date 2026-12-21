import numpy as np
import pytest

from saat72.planning.drone import (
    lawnmower_order,
    pack_sorties,
    plan_sorties,
    sortie_duration,
)
from saat72.planning.roads import build_graph, travel_matrix
from saat72.planning.sim import Policy, World, simulate
from saat72.planning.teams import assign_teams, nearest_cell
from saat72.planning.vehicles import VehicleType, task_duration_s

CFG = {"task_types": {"scan": {"swath_m": 100, "speed_mps": 8, "turn_min": 0.25},
                      "verify": {"duration_min": 3},
                      "search": {"base_min": 60, "per_damaged_building_min": 10, "max_min": 480}}}
DRONE = VehicleType("d", "air", ("scan",), cruise_speed_mps=15, endurance_min=41, usable_share=0.75, swap_min=5)


def _cells(n=60, seed=0, extent=4000):
    rng = np.random.default_rng(seed)
    return rng.uniform(0, extent, (n, 2)), rng.uniform(0, 1, n)


def test_task_durations():
    assert task_duration_s("scan", CFG) == pytest.approx((3 * 250 + 2 * 100) / 8 + 2 * 15)
    assert task_duration_s("search", CFG, exp_damaged=100) == 480 * 60


def test_plan_sorties_battery_and_single_visit():
    xy, val = _cells()
    serv = np.full(len(xy), task_duration_s("scan", CFG))
    launches = np.array([[0, 0], [4000, 4000.0]])
    s, dropped, _ = plan_sorties(xy, val, serv, ["scan"] * len(xy), np.arange(len(xy)), launches, [1, 1],
                                 DRONE.cruise_speed_mps, DRONE.usable_s, time_limit_s=3)
    seen = [c for x in s for c in x.cells]
    assert len(seen) == len(set(seen))                           # her hücre en fazla bir kez
    assert set(seen) | set(dropped.tolist()) == set(range(len(xy)))
    assert all(x.duration_s <= DRONE.usable_s + len(x.cells) for x in s)  # batarya (yuvarlama payı)
    assert len(dropped) == 0


def test_unreachable_cell_dropped():
    xy = np.array([[100.0, 0], [1e6, 0]])
    s, dropped, _ = plan_sorties(xy, np.array([1.0, 1.0]), np.array([60.0, 60.0]), ["scan"] * 2, np.arange(2),
                                 np.array([[0.0, 0]]), [1], 15, DRONE.usable_s, time_limit_s=1)
    assert dropped.tolist() == [1] and s[0].cells == [0]


def test_pack_sorties_keeps_order_and_battery():
    xy, val = _cells(40)
    serv = np.full(len(xy), 300.0)
    order = lawnmower_order((xy[:, 0] // 250).astype(int), (xy[:, 1] // 250).astype(int))
    s = pack_sorties(order, xy, val, serv, ["scan"] * len(xy), np.arange(len(xy)), np.array([[0.0, 0]]), 0,
                     15, DRONE.usable_s)
    assert [c for x in s for c in x.cells] == order.tolist()
    assert all(x.duration_s <= DRONE.usable_s for x in s)


def test_lawnmower_alternates_direction():
    ix, iy = np.array([0, 1, 2, 0, 1, 2]), np.array([0, 0, 0, 1, 1, 1])
    assert lawnmower_order(ix, iy).tolist() == [0, 1, 2, 5, 4, 3]


def test_sortie_duration():
    assert sortie_duration(np.array([0.0, 0]), np.array([[150.0, 0]]), [10.0], 15) == pytest.approx(30.0)


def test_assign_teams_unique_and_value_driven():
    travel = np.ones((5, 3)) * 600
    value = np.array([0.1, 1.0, 0.5])
    out = assign_teams([0, 1], np.array([3, 4]), np.arange(3), travel, value, np.full(3, 3600.0))
    assert sorted(out.values()) == [1, 2]
    # hücre sayısı ekipten az
    out = assign_teams([0, 1], np.array([3, 4]), np.array([1]), travel, value, np.full(3, 3600.0))
    assert list(out.values()) == [1]
    assert nearest_cell(0, np.arange(3), np.array([[5.0, 1.0, 3.0]])) == 1


def test_travel_matrix_toy_network():
    # 0 — 1000 m — 1 — 1000 m — 2, 10 m/s
    s = np.array([[0.0, 0], [1000, 0]])
    e = np.array([[1000.0, 0], [2000, 0]])
    g, nodes = build_graph(s, e, np.array([1000.0, 1000]), np.array([10.0, 10]))
    t = travel_matrix(g, nodes, np.array([[0, 10.0], [2000, 0], [1000, 0]]), targets=2, walk_mps=1)
    assert t[0, 1] == pytest.approx(10 + 200)    # yürüme 10 m + 2000 m yol
    assert t[2, 0] == pytest.approx(100 + 10)


def test_simulation_constraints():
    xy, val = _cells(30, extent=2000)
    n = len(xy)
    launches = np.array([[1000.0, 1000]])
    serv = np.full(n, task_duration_s("scan", CFG))
    plan, _, _ = plan_sorties(xy, val, serv, ["scan"] * n, np.arange(n), launches, [2], 15, DRONE.usable_s, 2)
    travel = np.vstack([np.linalg.norm(xy[:, None] - xy[None], axis=2),
                        np.linalg.norm(launches[:, None] - xy[None], axis=2)]) / 5
    w = World(xy, launches, val, val, np.full(n, 3600.0), travel, t_img=6 * 3600, horizon=72 * 3600)
    sim = {"wind_speed_factor_sd": 0.1, "endurance_factor_sd": 0.08, "drone_failure_per_sortie": 0.2,
           "drone_repair_h": 2, "team_travel_sigma": 0.2, "team_work_sigma": 0.3}
    for team in ("assign", "nearest"):
        r = simulate(w, Policy(plan, None, team, 1.5), DRONE, [2], [n, n], 3 * 3600, 4 * 3600, sim,
                     np.random.default_rng(1))
        assert all(f["duration"] <= f["limit"] + 1e-6 for f in r.flights)   # batarya aşılmıyor
        assert np.isfinite(r.drone_visit).all()                              # tüm hücreler gözlendi
        assert r.drone_visit.min() >= 3 * 3600 and r.team_visit.min() >= 4 * 3600
        assert np.isfinite(r.team_visit).sum() <= n
