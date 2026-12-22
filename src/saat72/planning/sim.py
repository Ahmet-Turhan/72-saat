"""T+0…T+72 SimPy simülasyonu: İHA sortileri ve kara ekipleri, basit pertürbasyonlarla.

Zamanlar saniye (T+0 = deprem anı). Hasar katmanı t_img anında devreye girer: İHA kuyruğunun önüne
hasar sonrası plan eklenir, ekipler hücre değerini öncelik ön tahmininden hasar sonrası önceliğe geçirir.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field

import numpy as np
import simpy

from .drone import Sortie
from .teams import assign_teams, nearest_cell
from .vehicles import VehicleType


@dataclass
class World:
    xy: np.ndarray                 # (n, 2) hücre merkezleri
    launches: np.ndarray           # (L, 2) kalkış / toplanma noktaları
    priority_pre: np.ndarray
    priority: np.ndarray
    work_s: np.ndarray             # ekip arama süresi
    travel: np.ndarray             # (n + L, n) yol süresi, s
    t_img: float
    horizon: float


@dataclass
class Policy:
    drone_pre: list[Sortie]
    drone_post: list[Sortie] | None
    team: str                      # "assign" veya "nearest"
    bonus: float = 1.0


@dataclass
class Result:
    drone_visit: np.ndarray
    verify_visit: np.ndarray
    team_visit: np.ndarray
    flights: list[dict] = field(default_factory=list)      # İHA uçuşları (zaman çizelgesi için ziyaretler dahil)
    team_trips: list[dict] = field(default_factory=list)   # ekip hareketleri


def simulate(w: World, pol: Policy, drone: VehicleType, n_drones: list[int], team_start: list[int],
             start_drone_s: float, start_team_s: float, sim: dict, rng: np.random.Generator | None,
             until: float | None = None) -> Result:
    """rng None → pertürbasyonsuz (nominal) çalıştırma."""
    env = simpy.Environment()
    n, n_l = len(w.xy), len(w.launches)
    res = Result(np.full(n, np.inf), np.full(n, np.inf), np.full(n, np.inf))
    queues = [deque(s for s in pol.drone_pre if s.launch == k) for k in range(n_l)]
    limit_s = drone.endurance_min * 60 * 0.9  # %10 iniş yedeği; plan bunun altında (usable_share)

    def draw(kind: str) -> float:
        if rng is None:
            return 1.0
        if kind == "wind":
            return max(0.5, rng.normal(1, sim["wind_speed_factor_sd"]))
        if kind == "endurance":
            return max(0.5, rng.normal(1, sim["endurance_factor_sd"]))
        return float(rng.lognormal(0, sim[kind]))

    def drone_proc(k: int, did: int):
        yield env.timeout(start_drone_s)
        home = w.launches[k]
        while True:
            q = queues[k]
            if not q:
                if pol.drone_post is not None and env.now < w.t_img:
                    yield env.timeout(w.t_img - env.now)
                    continue
                return
            s = q.popleft()
            todo = [(c, t, sv) for c, t, sv in zip(s.cells, s.tasks, s.service_s, strict=True)
                    if not (t == "scan" and np.isfinite(res.drone_visit[c])) and
                    not (t == "verify" and np.isfinite(res.verify_visit[c]))]
            if not todo:
                continue
            spd = drone.cruise_speed_mps * draw("wind")
            lim = limit_s * draw("endurance")
            fail_at = int(rng.integers(len(todo))) if rng is not None and rng.random() < sim["drone_failure_per_sortie"] else -1
            t0, pos, done, visits = env.now, home, 0, []
            for i, (c, task, sv) in enumerate(todo):
                leg = np.linalg.norm(w.xy[c] - pos) / spd
                back = np.linalg.norm(w.xy[c] - home) / spd
                if (env.now - t0) + leg + sv + back > lim:
                    break
                yield env.timeout(leg + sv)
                pos, done = w.xy[c], i + 1
                arr = res.verify_visit if task == "verify" else res.drone_visit
                arr[c] = min(arr[c], env.now)
                res.drone_visit[c] = min(res.drone_visit[c], env.now)
                visits.append((c, task, env.now - sv, env.now))  # (hücre, görev, varış, bitiş)
                if i == fail_at:
                    break
            yield env.timeout(np.linalg.norm(pos - home) / spd)
            res.flights.append({"drone": did, "launch": k, "start": t0, "visits": visits, "duration": env.now - t0, "limit": lim,
                                "cells": done, "planned": len(todo), "failed": fail_at >= 0 and done == fail_at + 1})
            rest = todo[done:]
            if rest:  # yarım kalan hücreler bir sonraki sortiye
                c, t, sv = zip(*rest, strict=True)
                q.appendleft(Sortie(k, list(c), list(t), list(sv), 0.0, batch=s.batch))
            yield env.timeout(sim["drone_repair_h"] * 3600 if res.flights[-1]["failed"] else drone.swap_min * 60)

    def replan():
        yield env.timeout(w.t_img)
        if pol.drone_post is not None:
            for k in range(n_l):
                queues[k].extendleft(reversed([s for s in pol.drone_post if s.launch == k]))

    # --- ekipler ---
    claimed = np.zeros(n, bool)
    free: list[tuple[int, int]] = []        # (ekip, bulunduğu yer satırı)
    waits: dict[int, simpy.Event] = {}
    wake = [env.event()]

    def value_now() -> np.ndarray:
        v = w.priority_pre if env.now < w.t_img else w.priority
        return v * np.where(res.drone_visit <= env.now, pol.bonus, 1.0)

    def dispatcher():
        while True:
            yield wake[0]
            wake[0] = env.event()
            yield env.timeout(0)            # aynı anda boşalan ekipler toplansın
            batch, free[:] = list(free), []
            cand = np.flatnonzero(~claimed & np.isfinite(w.travel[0]))
            choice: dict[int, int] = {}
            if pol.team == "assign":
                choice = _assign(batch, cand)
            else:
                for t, p in batch:
                    rest = cand[~claimed[cand]]
                    if rest.size:
                        choice[t] = nearest_cell(p, rest, w.travel)
                        claimed[choice[t]] = True
            for t, _ in batch:
                c = choice.get(t)
                if c is not None:
                    claimed[c] = True
                waits.pop(t).succeed(c)

    def _assign(batch, cand):
        if not batch:
            return {}
        pos = np.full(max(t for t, _ in batch) + 1, -1)
        for t, p in batch:
            pos[t] = p
        return assign_teams([t for t, _ in batch], pos, cand, w.travel, value_now(), w.work_s)

    def team_proc(t: int, place: int):
        yield env.timeout(start_team_s)
        while True:
            ev = env.event()
            waits[t] = ev
            free.append((t, place))
            if not wake[0].triggered:
                wake[0].succeed()
            c = yield ev
            if c is None:
                return
            depart = env.now
            yield env.timeout(w.travel[place, c] * draw("team_travel_sigma"))
            res.team_visit[c] = env.now
            work = w.work_s[c] * draw("team_work_sigma")
            # ufuk içinde bitmeyen işler de kaydedilsin: bitiş baştan hesaplanır
            res.team_trips.append({"team": t, "from": place, "cell": c, "depart": depart, "arrive": env.now,
                                   "end": env.now + work})
            yield env.timeout(work)
            place = c

    did = 0
    for launch, nd in enumerate(n_drones):
        for _ in range(nd):
            env.process(drone_proc(launch, did))
            did += 1
    env.process(replan())
    env.process(dispatcher())
    for t, place in enumerate(team_start):
        env.process(team_proc(t, place))
    env.run(until=until or w.horizon)
    return res
