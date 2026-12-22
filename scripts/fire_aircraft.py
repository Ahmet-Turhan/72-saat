"""Söndürme uçağı / helikopter görevlendirmesi: her karar anında hedef hücre ve su alma noktası.

Su kaynakları OSM'den: kıyı çizgisi (deniz) ve su yüzeyleri (göl, baraj, gölet). Su alan uçak yalnız deniz ve
büyük göllerden, kovalı helikopter her su yüzeyinden su alır.

İki yöntem aynı araç ve tur modeliyle karşılaştırılır:
- öncelikli: hedef değeri = yangın önceliği (maruziyet × tehdit × erişim)
- basit: hedef değeri = yalnız tehdit (cepheye yakınlık; maruziyete bakmaz)
Yangın davranışı / söndürme etkisi modellenmez. Ölçülen şey hedeflemedir: suyun ne kadarı, gerçekte sonraki
24 saatte yangının ulaştığı ve içinde insan veya bina olan hücrelere gitti (ana ölçüt, önceden tanımlı).
İkinci ölçüt (ana ölçütün sonuçları görüldükten sonra eklendi): aynı su payı, hücrenin maruziyetiyle (0..1)
ağırlıklı; tek binalı bir hücre ile mahalleyi ayırır.

Girdi: data/processed/fire/<bölge>_cells.geojson ve _timeline.csv.gz (scripts/build_fire_priority.py), OSM PBF.
Çıktı: data/processed/fire/<bölge>_aircraft.csv, data/processed/fire/<bölge>_water.geojson, reports/fire_aircraft.json
Kullanım: python -I scripts/fire_aircraft.py
"""

from __future__ import annotations

import json
import sys
import tomllib
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import shapely

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from saat72.fire.aircraft import (
    aircraft_types,
    allocate,
    litres_per_hour,
    water_distance,
)
from saat72.priority.scoring import normalize
from saat72.regions import areas

OUT = ROOT / "data/processed/fire"


def sample_lines(geoms, step: float) -> np.ndarray:
    pts = []
    for g in geoms:
        n = max(int(g.length // step), 1)
        pts.append(shapely.get_coordinates(g.interpolate(np.linspace(0, g.length, n + 1))))
    return np.vstack(pts) if pts else np.empty((0, 2))


def water_sources(poly, crs: str, cfg: dict) -> gpd.GeoDataFrame:
    w = cfg["water"]
    box = gpd.GeoSeries([poly.buffer(w["search_km"] * 1000)], crs=crs).to_crs(4326).total_bounds
    pbf = max(ROOT.glob("data/raw/osm/turkey-*.osm.pbf"))
    coast = pyogrio.read_dataframe(pbf, layer="lines", bbox=tuple(box), columns=["other_tags"],
                                   where="other_tags LIKE '%\"natural\"=>\"coastline\"%'").to_crs(crs)
    lakes = pyogrio.read_dataframe(pbf, layer="multipolygons", bbox=tuple(box), columns=["natural", "landuse"],
                                   where="natural = 'water' OR landuse = 'reservoir'").to_crs(crs)
    lakes = lakes[lakes.area >= w["heli_min_ha"] * 1e4]
    rows = []
    for xy in sample_lines(coast.geometry, w["coast_step_m"]):
        rows.append({"kind": "sea", "scooper": True, "x": xy[0], "y": xy[1]})
    for g in lakes.geometry:
        big = g.area >= w["scooper_min_km2"] * 1e6
        for xy in sample_lines([g.boundary], w["coast_step_m"]):
            rows.append({"kind": "lake", "scooper": bool(big), "x": xy[0], "y": xy[1]})
    d = pd.DataFrame(rows)
    return gpd.GeoDataFrame(d, geometry=gpd.points_from_xy(d.x, d.y), crs=crs)


def daylight_hours(t: float, step: float, t0: pd.Timestamp, day: list[float]) -> float:
    """[t, t+step) aralığının gün ışığına denk gelen saati."""
    hrs = np.arange(t, t + step, 0.25) + 0.125
    utc_h = ((t0 + pd.to_timedelta(hrs, unit="h")).hour + (t0 + pd.to_timedelta(hrs, unit="h")).minute / 60)
    return float(((utc_h >= day[0]) & (utc_h < day[1])).sum() * 0.25)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    cfg = tomllib.loads((ROOT / "configs/fire.toml").read_text(encoding="utf-8"))
    types = aircraft_types(cfg)
    fleet = [types[k] for k, n in cfg["aerial_fleet"].items() for _ in range(n)]
    ac, step, hz = cfg["aerial"], cfg["timeline"]["step_h"], cfg["threat"]["horizon_h"]
    report = {}
    for name, area in areas("wildfire").items():
        crs = area.crs
        cells = gpd.read_file(OUT / f"{name}_cells.geojson").to_crs(crs)
        ctr = cells.geometry.centroid
        xy = np.c_[ctr.x, ctr.y]
        idx = pd.Series(np.arange(len(cells)), index=cells.cell_id)
        exposed = ((cells.population > 0) | (cells.n_buildings > 0)).to_numpy()
        first = cells.first_h.to_numpy(float)
        we = cfg["exposure"]
        expo = (we["population"] * normalize(cells.population.to_numpy()) + we["buildings"]
                * normalize(cells.footprint_m2.to_numpy())) / (we["population"] + we["buildings"])
        water = water_sources(area.polygon(crs), crs, cfg)
        water.to_crs(4326).to_file(OUT / f"{name}_water.geojson", driver="GeoJSON")
        wd, wi = {}, {}
        for k, a in types.items():
            sub = water[water.scooper] if a.water == "scooper" else water
            d, n = water_distance(xy, sub[["x", "y"]].to_numpy())
            wd[k] = d
            wi[k] = np.where(n >= 0, sub.index.to_numpy()[np.clip(n, 0, None)], -1)  # water tablosundaki satır
        lph_all = np.vstack([litres_per_hour(a, wd[a.name]) for a in fleet])  # araç × hücre
        tl = pd.read_csv(OUT / f"{name}_timeline.csv.gz")
        t0 = pd.Timestamp(area.event.origin_utc)
        plans, evals = [], []
        for t, s in tl.groupby("t"):
            dh = daylight_hours(float(t), step, t0, ac["daylight_utc"])
            i = idx[s.cell_id].to_numpy()
            ok = (~s.burnt.to_numpy()) & (s.front_dist_m.fillna(np.inf).to_numpy() <= ac["target_max_front_m"])
            if dh == 0 or not ok.any():
                continue
            tgt = i[ok]
            label = np.isfinite(first[tgt]) & (first[tgt] > t) & (first[tgt] <= t + hz) & exposed[tgt]
            row = {"t_h": float(t), "daylight_h": dh, "targets": int(ok.sum())}
            for method, v in (("priority", s.priority.to_numpy()[ok]), ("threat_only", s.threat.to_numpy()[ok])):
                choice, load = allocate(v, lph_all[:, tgt], ac["saturation_lph"])
                tot = load.sum()
                row[f"{method}_litres"] = round(float(tot * dh))
                row[f"{method}_useful_share"] = round(float(load[label].sum() / tot), 4) if tot > 0 else np.nan
                row[f"{method}_exposure_share"] = (round(float((load * label * expo[tgt]).sum() / tot), 4)
                                                   if tot > 0 else np.nan)
                for k, j in enumerate(choice):
                    if j >= 0:
                        plans.append({"t": float(t), "method": method, "aircraft": f"{fleet[k].name}-{k + 1}",
                                      "type": fleet[k].name, "cell_id": cells.cell_id.iloc[tgt[j]],
                                      "lph": round(float(lph_all[k, tgt[j]])),
                                      "water_m": round(float(wd[fleet[k].name][tgt[j]])),
                                      "water_idx": int(wi[fleet[k].name][tgt[j]])})
            evals.append(row)
        pd.DataFrame(plans).to_csv(OUT / f"{name}_aircraft.csv", index=False)
        e = pd.DataFrame(evals)
        valid = e.dropna(subset=["priority_useful_share", "threat_only_useful_share"])
        report[name] = {
            "water_points": {"sea": int((water.kind == "sea").sum()), "lake": int((water.kind == "lake").sum()),
                             "scooper_usable": int(water.scooper.sum())},
            "decision_steps": len(e),
            "mean_water_dist_m": {k: round(float(np.median(v[np.isfinite(v)]))) for k, v in wd.items()},
            "litres_total": {"priority": int(e.priority_litres.sum()), "threat_only": int(e.threat_only_litres.sum())},
            "useful_share_mean": {"priority": round(float(valid.priority_useful_share.mean()), 4),
                                  "threat_only": round(float(valid.threat_only_useful_share.mean()), 4)},
            "exposure_share_mean": {"priority": round(float(valid.priority_exposure_share.mean()), 4),
                                    "threat_only": round(float(valid.threat_only_exposure_share.mean()), 4)},
            "steps_priority_better": int((valid.priority_useful_share > valid.threat_only_useful_share).sum()),
            "steps_threat_only_better": int((valid.priority_useful_share < valid.threat_only_useful_share).sum()),
            "per_step": e.round(4).to_dict("records"),
        }
        r = report[name]
        print(name, json.dumps({k: r[k] for k in r if k != "per_step"}, ensure_ascii=False), flush=True)
    (ROOT / "reports/fire_aircraft.json").write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
