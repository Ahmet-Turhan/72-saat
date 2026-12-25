"""Depreme hazırlık ekranının verisi: resmî toplanma alanları, onlara uzak oturanlar, yumuşak ova zemini, sondaj ölçümleri.

Yumuşak zemin scripts/check_ground.py'nin tahminidir (sınavı: genç çökelin %74'ü, kayanın %0'ı işaretli; hedef %80 / %20).
Uzaklık kuş uçuşudur; 1 km sınırı kendi seçimimizdir (yaklaşık 15 dakikalık yürüyüş), resmî ölçüt değildir.
Çıktı: web/src/pilot/hazirlik.json, web/public/pilot/zemin.png. Kullanım: PYTHONPATH=scripts python scripts/build_readiness.py
"""

from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np
from check_flood import cells
from check_ground import soft
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy.spatial import cKDTree
from shapely.geometry import Point, Polygon

ROOT = Path(__file__).resolve().parents[1]
DISTRICT, FAR_M, REACH_M, COLOR = "Fethiye", 1000, 2500, (176, 96, 16)


def main() -> None:
    info = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))
    read = lambda n: list(csv.DictReader((ROOT / f"data/reference/{n}.csv").open(encoding="utf-8")))
    m, _, d = soft()
    on = lambda lon, lat: m[cells(np.array(lon, float), np.array(lat, float), d)]
    to = Transformer.from_crs(4326, 32635, always_xy=True)
    areas = read("fethiye_assembly_areas")
    alon, alat = [float(a["lon"]) for a in areas], [float(a["lat"]) for a in areas]
    places = [p for p in info["places"] if p[5] and p[4]]
    pts = np.load(ROOT / "data/processed/pilot/hrsl_points.npz")
    xy, n = pts["xy"], pts["n"]
    dist, near = cKDTree(np.c_[to.transform([p[2] for p in places], [p[3] for p in places])]).query(xy)
    lon, lat = Transformer.from_crs(32635, 4326, always_xy=True).transform(*xy.T)
    r, c = cells(lon, lat, d)
    ok = (dist <= REACH_M) & (r >= 0) & (c >= 0) & (r < m.shape[0]) & (c < m.shape[1])
    r, c, near, n, xy = r[ok], c[ok], near[ok], n[ok], xy[ok]
    count = lambda w: np.bincount(near, n * w, len(places))
    walk = cKDTree(np.c_[to.transform(alon, alat)]).query(xy)[0]
    here = np.array([p[4] == DISTRICT for p in places])
    table = lambda v, keep: {f"{p[2]},{p[3]}": round(x) for p, x, k in zip(places, v, keep, strict=True) if k and x >= 10}
    total, far, weak = count(1.0), count(walk > FAR_M), count(m[r, c])
    fac = {k: [[x[1], x[2]] for x in info["facilities"][k] if on([x[1]], [x[2]])[0]] for k in ("hospital", "fire_station", "school")}
    worse = lambda b: max(float(b["severity_spt"]), float(b["severity_vs"]))
    # listedeki mahalle ile koordinat uyuşuyor mu: sınırı açık haritada olan mahallenin dışına düşenler
    hood = {b["name"].removesuffix(" Mahallesi").removesuffix(" Mahalle"): b["rings"] for b in info["boundaries"]}
    odd = [k for k, a in enumerate(areas) if a["hood"] in hood and not any(Polygon(q).contains(Point(alon[k], alat[k])) for q in hood[a["hood"]])]
    out = {"district": DISTRICT, "list_date": "2021-07-09", "people": round(total[here].sum()), "far_people": round(far[here].sum()), "soft_people": round(weak[here].sum()),
           "areas": [[a["name"], a["hood"], x, y, int(s)] for a, x, y, s in zip(areas, alon, alat, on(alon, alat), strict=True)],
           "odd": odd, "far": table(far, here), "soft": table(weak, here | True), "soft_facilities": fac,
           "boreholes": [[float(b["lon"]), float(b["lat"]), 0 if worse(b) == 0 else 1 if worse(b) < 35 else 2] for b in read("fethiye_boreholes")]}
    (ROOT / "web/src/pilot/hazirlik.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    mask = Image.new("1", m.shape[::-1])
    draw = ImageDraw.Draw(mask)
    for x in info["districts"]:
        for ring in x["rings"]:
            a = np.array(ring, float)
            rr, cc = cells(a[:, 0], a[:, 1], d)
            draw.polygon(list(zip(cc.tolist(), rr.tolist(), strict=True)), fill=1)
    img = Image.fromarray((m & np.array(mask)).astype(np.uint8), "P")
    img.putpalette([0, 0, 0, *COLOR])
    img.save(ROOT / "web/public/pilot/zemin.png", optimize=True, transparency=0, bits=1)
    print({k: out[k] for k in ("people", "far_people", "soft_people")}, "zeminde alan", sum(a[4] for a in out["areas"]), {k: len(v) for k, v in fac.items()})
    name = {f"{p[2]},{p[3]}": p[0] for p in places}
    print("uzakta oturan:", sorted(((v, name[k]) for k, v in out["far"].items()), reverse=True)[:16])
    print("zemin:", sorted(((v, name[k]) for k, v in out["soft"].items()), reverse=True)[:10], (ROOT / "web/public/pilot/zemin.png").stat().st_size // 1000, "kB", m.shape)


if __name__ == "__main__":
    main()
