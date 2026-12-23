"""İHA + kara ekibi planı ve T+0…T+72 simülasyonu; optimize plan ile basit yöntemin karşılaştırması.

Optimize: İHA sortileri OR-Tools ile (değer = öncelik ön tahmini, hasar katmanı gelince öncelik × belirsizlik
ve en öncelikli hücrelere doğrulama), ekipler OR-Tools atamasıyla (değer / (yol + iş), İHA'nın gördüğü hücre bonuslu).
Basit yöntem: İHA ızgara tarama (satır satır), ekipler en yakın hücre.
Metrikler: öncelik × belirsizlik ağırlıklı ilk gözlem süresi (İHA veya ekip), öncelik ağırlıklı ekip varış süresi.
Çıktı: data/processed/plan/<bölge>_{cells,sorties}.geojson, reports/simulation_runs.csv,
reports/simulation_summary.csv, reports/planning_timing.json
Kullanım: uv run python -I scripts/run_planning.py [--regions Islahiye] [--reps 50]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import tomllib
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import LineString

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from build_priority import road_network
from scipy.spatial import cKDTree

from saat72.planning.drone import (
    lawnmower_order,
    order_sorties,
    pack_sorties,
    plan_sorties,
)
from saat72.planning.roads import build_graph, edge_speed_mps, travel_matrix
from saat72.planning.sim import Policy, World, simulate
from saat72.planning.vehicles import task_duration_s, vehicle_types
from saat72.regions import Area, areas

H = 3600.0


def weighted_kmeans(xy: np.ndarray, w: np.ndarray, k: int, seed: int = 0, iters: int = 50) -> np.ndarray:
    """Ağırlıklı k-ortalama (kalkış noktaları önceliği yüksek bölgelerin ortasında olsun)."""
    rng = np.random.default_rng(seed)
    w = np.maximum(w, 1e-9)
    c = [xy[np.argmax(w)]]
    while len(c) < k:  # k-means++ başlangıcı
        d = np.min(np.linalg.norm(xy[:, None] - np.array(c)[None], axis=2), axis=1) ** 2 * w
        c.append(xy[rng.choice(len(xy), p=d / d.sum())])
    c = np.array(c)
    for _ in range(iters):
        lab = np.argmin(np.linalg.norm(xy[:, None] - c[None], axis=2), axis=1)
        c = np.array([np.average(xy[lab == j], axis=0, weights=w[lab == j]) if (lab == j).any() else c[j]
                      for j in range(k)])
    return c


def split(n: int, k: int) -> list[int]:
    return [n // k + (1 if i < n % k else 0) for i in range(k)]


def plan_batches(order: np.ndarray, xy, value, serv, tasks, cell_idx, launches, per_launch, drone, pcfg, batch0=0):
    """Değer sırasıyla gruplar halinde OR-Tools; bir gruptan düşen hücreler sonrakine geçer."""
    sorties, times, carry, b = [], [], np.array([], int), batch0
    rest = order.copy()
    while rest.size or carry.size:
        take = pcfg["batch_cells"] - carry.size
        idx = np.concatenate([carry, rest[:max(take, 0)]])
        rest = rest[max(take, 0):]
        s, dropped, dt = plan_sorties(xy[idx], value[idx], serv[idx], [tasks[i] for i in idx], cell_idx[idx],
                                      launches, per_launch, drone.cruise_speed_mps, drone.usable_s,
                                      pcfg["time_limit_s"], batch=b, solution_limit=pcfg["solution_limit"])
        times.append({"batch": b, "nodes": int(idx.size), "sorties": len(s), "solve_s": round(dt, 2)})
        sorties += s
        new_carry = idx[dropped]
        reachable = np.linalg.norm(xy[new_carry][:, None] - launches[None], axis=2).min(1) * 2 \
            / drone.cruise_speed_mps + serv[new_carry] <= drone.usable_s
        if new_carry.size and new_carry.size == idx.size:  # ilerleme yok: ulaşılamayanlar bırakılır
            break
        carry, b = new_carry[reachable], b + 1
    return order_sorties(sorties), times


def metrics(res, w_ver: np.ndarray, w_pri: np.ndarray, horizon: float) -> dict:
    v = np.minimum(np.minimum(res.drone_visit, res.team_visit), horizon) / H
    t = np.minimum(res.team_visit, horizon) / H
    out = {"verify_wmean_h": float(np.average(v, weights=w_ver)), "team_wmean_h": float(np.average(t, weights=w_pri))}
    for h in (6, 12, 24):
        out[f"verified_share_{h}h"] = float(w_ver[v <= h].sum() / w_ver.sum())
    for h in (24, 48, 72):
        out[f"team_share_{h}h"] = float(w_pri[t < h].sum() / w_pri.sum())
    fl = res.flights
    out["sorties"] = len(fl)
    out["failures"] = int(sum(f["failed"] for f in fl))
    out["battery_violations"] = int(sum(f["duration"] > f["limit"] + 1e-6 for f in fl))
    out["team_cells"] = int(np.isfinite(res.team_visit).sum())
    return out


def post_phase(nominal, post, dv, xy, floor, cfg, dp, launches, per_launch, drone, scan_s):
    """Hasar katmanı sonrası İHA planı: en öncelikli hücrelere doğrulama + o ana dek görülmemişlerin taranması."""
    ver = np.argsort(-post)[:dp["verify_top_n"]]
    unseen = np.flatnonzero(~np.isfinite(nominal.drone_visit))
    unseen = unseen[np.argsort(-dv[unseen])]
    node_cell = np.concatenate([ver, unseen])
    node_val = np.maximum(np.concatenate([post[ver], dv[unseen]]), floor)
    node_serv = np.concatenate([np.full(ver.size, task_duration_s("verify", cfg)), np.full(unseen.size, scan_s)])
    node_task = ["verify"] * ver.size + ["scan"] * unseen.size
    return plan_batches(np.argsort(-node_val), xy[node_cell], node_val, node_serv, node_task,
                        node_cell, launches, per_launch, drone, dp, batch0=100)


def run_region(area: Area, cfg: dict, pcfg_priority: dict, reps: int) -> tuple[list[dict], dict]:
    t_start = time.perf_counter()
    region, CRS = area.name, area.crs
    vt = vehicle_types(cfg)
    drone, team = vt["recon_drone"], vt["ground_team"]
    fleet = cfg["fleet"][region]
    dp = cfg["drone_planner"] | fleet.get("drone_planner", {})  # bölgeye özel planlayıcı ayarı (ör. parti boyu)
    origin = pd.Timestamp(area.event.origin_utc)
    horizon = cfg["event"]["horizon_h"] * H
    summ = json.loads((ROOT / "reports/priority_summary.json").read_text(encoding="utf-8"))[region]
    scenario = summ["damage_layer_available_utc"] is None  # görüntüsüz senaryo: hasar katmanı ufuk içinde hiç gelmez
    t_img = horizon + H if scenario else (pd.Timestamp(summ["damage_layer_available_utc"]) - origin).total_seconds()

    cells = gpd.read_file(ROOT / f"data/processed/priority/{region}_cells.geojson").to_crs(CRS)
    cells = cells[cells.n_buildings > 0].reset_index(drop=True)
    xy = np.c_[cells.centroid.x, cells.centroid.y]
    n = len(cells)
    pre, post, dv = (cells[c].to_numpy(float) for c in ("priority_pre", "priority", "drone_value"))
    floor = dp["value_floor"]

    # yol ağı, kalkış/toplanma noktaları, seyahat süreleri
    poly = area.polygon(CRS)
    roads, _ = road_network(poly, CRS, pcfg_priority, area.ems_aoi)
    st = np.array([g.coords[0] for g in roads.geometry])
    en = np.array([g.coords[-1] for g in roads.geometry])
    graph, nodes = build_graph(st, en, roads.length.to_numpy(), edge_speed_mps(roads.highway.to_numpy(), cfg["road_speed_kmh"]))
    if "launch_lonlat" in fleet:  # config'de verilmiş kalkış noktaları
        ll = np.asarray(fleet["launch_lonlat"], float)
        pts = gpd.GeoSeries(gpd.points_from_xy(ll[:, 0], ll[:, 1]), crs=4326).to_crs(CRS)
        centers = np.c_[pts.x, pts.y]
        fleet = fleet | {"launch_points": len(ll)}
    else:  # yoksa öncelik ağırlıklı k-ortalama
        centers = weighted_kmeans(xy, pre, fleet["launch_points"], seed=cfg["simulation"]["seed"])
    launches = nodes[cKDTree(nodes).query(centers)[1]]  # açık alan varsayımı: yol üzerindeki nokta
    t0 = time.perf_counter()
    travel = travel_matrix(graph, nodes, np.vstack([xy, launches]), n, team.walk_speed_mps)
    t_travel = time.perf_counter() - t0
    work = np.array([task_duration_s("search", cfg, exp_damaged=e) for e in cells.exp_damaged])
    scan_s = task_duration_s("scan", cfg)
    per_launch = split(fleet["drones"], fleet["launch_points"])
    team_start = [n + i % fleet["launch_points"] for i in range(fleet["teams"])]
    world = World(xy, launches, pre, post, work, travel, t_img, horizon)
    sim = cfg["simulation"]
    args = {"drone": drone, "n_drones": per_launch, "team_start": team_start,
            "start_drone_s": fleet["drones_from_h"] * H, "start_team_s": fleet["teams_from_h"] * H, "sim": sim}

    # --- optimize plan: ön tahmin aşaması ---
    serv = np.full(n, scan_s)
    tasks = ["scan"] * n
    plan_pre, times_pre = plan_batches(np.argsort(-pre), xy, np.maximum(pre, floor), serv, tasks, np.arange(n),
                                       launches, per_launch, drone, dp)
    nominal = simulate(world, Policy(plan_pre, None, "assign", cfg["team_planner"]["drone_verified_bonus"]),
                       rng=None, until=t_img, **args)
    # --- hasar katmanı aşaması: doğrulama (en öncelikli) + gözlenmemiş hücrelerin taranması ---
    if scenario:  # ön tahmin planı tüm ufuk boyunca geçerli
        plan_post, times_post = [], []
    else:
        plan_post, times_post = post_phase(nominal, post, dv, xy, floor, cfg, dp, launches, per_launch, drone, scan_s)

    # --- basit yöntem: ızgara tarama ---
    lab = np.argmin(np.linalg.norm(xy[:, None] - launches[None], axis=2), axis=1)
    plan_base = []
    for k in range(len(launches)):
        idx = np.flatnonzero(lab == k)
        order = idx[lawnmower_order(cells.ix.to_numpy()[idx], cells.iy.to_numpy()[idx])]
        plan_base += pack_sorties(order, xy, pre, serv, tasks, np.arange(n), launches, k,
                                  drone.cruise_speed_mps, drone.usable_s)
    bonus = cfg["team_planner"]["drone_verified_bonus"]
    policies = {"optimized": Policy(plan_pre, plan_post or None, "assign", bonus),
                "baseline": Policy(plan_base, None, "nearest")}

    # --- nominal tam çalıştırma (plan çıktısı) ---
    out_dir = ROOT / "data/processed/plan"
    out_dir.mkdir(parents=True, exist_ok=True)
    nom = simulate(world, policies["optimized"], rng=None, **args)
    nom_b = simulate(world, policies["baseline"], rng=None, **args)
    g = cells[["cell_id", "priority", "priority_pre", "uncertainty", "drone_value", "geometry"]].copy()
    for name, r in (("opt", nom), ("base", nom_b)):
        g[f"{name}_drone_h"] = np.round(np.where(np.isfinite(r.drone_visit), r.drone_visit / H, np.nan), 2)
        g[f"{name}_team_h"] = np.round(np.where(np.isfinite(r.team_visit), r.team_visit / H, np.nan), 2)
    g.to_crs(4326).to_file(out_dir / f"{region}_cells.geojson", driver="GeoJSON")
    # zaman çizelgesi (panel): nominal çalıştırmada İHA uçuşları ve ekip hareketleri, saat cinsinden
    def tl(r):
        hr = lambda x: round(float(x) / H, 4)
        return {"flights": [{"drone": f["drone"], "launch": f["launch"], "start": hr(f["start"]),
                             "end": hr(f["start"] + f["duration"]), "failed": bool(f["failed"]),
                             "visits": [[int(c), t, hr(a), hr(e)] for c, t, a, e in f["visits"]]} for f in r.flights],
                "trips": [{"team": x["team"], "from": int(x["from"]), "cell": int(x["cell"]), "depart": hr(x["depart"]),
                           "arrive": hr(x["arrive"]), "end": hr(x["end"])} for x in r.team_trips]}
    ll = gpd.GeoSeries(gpd.points_from_xy(*launches.T), crs=CRS).to_crs(4326)
    timeline = {"area": region, "origin_utc": area.event.origin_utc,
                "damage_layer_h": None if scenario else round(t_img / H, 3),
                "horizon_h": horizon / H, "drones_from_h": fleet["drones_from_h"], "teams_from_h": fleet["teams_from_h"],
                "cells": cells.cell_id.tolist(), "launches": [[round(p.x, 6), round(p.y, 6)] for p in ll],
                "n_cells": n, "optimized": tl(nom), "baseline": tl(nom_b)}
    (out_dir / f"{region}_timeline.json").write_text(json.dumps(timeline), encoding="utf-8")
    rows = []
    for phase, plan in (("pre", plan_pre), ("post", plan_post), ("baseline", plan_base)):
        for i, s in enumerate(plan):
            pts = [launches[s.launch], *xy[s.cells], launches[s.launch]]
            rows.append({"phase": phase, "order": i, "launch": s.launch, "batch": s.batch, "n_cells": len(s.cells),
                         "tasks": ",".join(s.tasks), "duration_min": round(s.duration_s / 60, 2),
                         "value": round(s.value, 4), "geometry": LineString(pts)})
    gpd.GeoDataFrame(rows, crs=CRS).to_crs(4326).to_file(out_dir / f"{region}_sorties.geojson", driver="GeoJSON")
    gpd.GeoDataFrame({"launch": range(len(launches))}, geometry=gpd.points_from_xy(*launches.T), crs=CRS) \
        .to_crs(4326).to_file(out_dir / f"{region}_launch_points.geojson", driver="GeoJSON")

    # --- çok tekrarlı simülasyon ---
    runs = []
    t0 = time.perf_counter()
    for name, pol in policies.items():
        for r in range(reps):  # reps = 0: sadece plan ve zaman çizelgesi
            rng = np.random.default_rng([sim["seed"], r])  # iki yöntem aynı tohumları kullanır
            res = simulate(world, pol, rng=rng, **args)
            runs.append({"region": region, "method": name, "rep": r, **metrics(res, dv, post, horizon)})
    t_sim = time.perf_counter() - t0
    timing = {
        "cells": n, "launch_points": len(launches), "travel_matrix_s": round(t_travel, 1),
        "damage_layer_h": None if scenario else round(t_img / H, 2),
        "drone_plan_pre": times_pre, "drone_plan_post": times_post,
        "max_batch_solve_s": max(t["solve_s"] for t in times_pre + times_post),
        "sorties": {"pre": len(plan_pre), "post": len(plan_post), "baseline": len(plan_base)},
        "simulation_s_per_run": round(t_sim / (2 * reps), 2) if reps else None, "total_s": round(time.perf_counter() - t_start, 1),
    }
    return runs, timing


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--regions", nargs="+", default=list(areas("earthquake")))
    ap.add_argument("--reps", type=int, default=None)
    a = ap.parse_args()
    cfg = tomllib.loads((ROOT / "configs/resources.toml").read_text(encoding="utf-8"))
    pcfg = tomllib.loads((ROOT / "configs/priority.toml").read_text(encoding="utf-8"))
    reps = cfg["simulation"]["replications"] if a.reps is None else a.reps
    runs_path, timing_path = ROOT / "reports/simulation_runs.csv", ROOT / "reports/planning_timing.json"
    all_runs = pd.read_csv(runs_path) if runs_path.exists() else pd.DataFrame()
    timing = json.loads(timing_path.read_text(encoding="utf-8")) if timing_path.exists() else {}
    for region, area in areas("earthquake").items():
        if region not in a.regions:
            continue
        runs, tm = run_region(area, cfg, pcfg, reps)
        if not reps:  # sadece plan/zaman çizelgesi yenilendi; simülasyon sonuçlarına dokunma
            print(region, "plan + timeline written", flush=True)
            continue
        timing[region] = tm
        df = pd.DataFrame(runs)
        all_runs = pd.concat([all_runs[all_runs.region != region] if len(all_runs) else all_runs, df], ignore_index=True)
        print(region, json.dumps({k: tm[k] for k in ("cells", "max_batch_solve_s", "sorties", "simulation_s_per_run",
                                                     "total_s")}), flush=True)
        print(df.groupby("method")[["verify_wmean_h", "verified_share_6h", "verified_share_12h", "team_wmean_h",
                                    "team_share_24h", "sorties", "battery_violations"]].mean().round(3).to_string(),
              flush=True)
    all_runs.to_csv(runs_path, index=False)
    timing_path.write_text(json.dumps(timing, indent=1), encoding="utf-8")
    # özet: ortalama, %5–%95 ve eşli fark (aynı tohum)
    rows = []
    for (region, method), d in all_runs.groupby(["region", "method"]):
        for m in [c for c in d.columns if c not in ("region", "method", "rep")]:
            rows.append({"region": region, "method": method, "metric": m, "mean": d[m].mean(),
                         "p05": d[m].quantile(0.05), "p50": d[m].median(), "p95": d[m].quantile(0.95)})
    piv = all_runs.pivot_table(index=["region", "rep"], columns="method", values=["verify_wmean_h", "team_wmean_h"])
    for m in ("verify_wmean_h", "team_wmean_h"):
        diff = (piv[(m, "optimized")] - piv[(m, "baseline")]).groupby(level=0)
        for region, d in diff:
            rows.append({"region": region, "method": "optimized_minus_baseline", "metric": m, "mean": d.mean(),
                         "p05": d.quantile(0.05), "p50": d.median(), "p95": d.quantile(0.95),
                         "share_optimized_better": float((d < 0).mean())})
    pd.DataFrame(rows).round(4).to_csv(ROOT / "reports/simulation_summary.csv", index=False)


if __name__ == "__main__":
    main()
