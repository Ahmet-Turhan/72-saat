"""Kıyı bölümünün verisi: alçak kıyıda oturanlar ve konaklayanlar, orada kalan toplanma alanları, yoldan en yakın yüksek yer.

Alçak kıyı scripts/check_coast.py'nin ölçüsüdür (hesaplanmış su basma alanının %99,6'sını kapsıyor, 2,2 kat geniş).
Yüksek yer: denizden en az 30 m yüksek ya da kıyıdan en az 3 km içeride olan kavşak (Kızılhaç ve NOAA'nın genel önerisi).
Uzaklık yol ağı üzerindendir (scripts/build_roads.py); toprak yol sayılmaz, süre hesaplanmaz.
Çıktı: web/src/pilot/kiyi.json, web/public/pilot/kiyi.png. Kullanım: PYTHONPATH=scripts python scripts/build_coast.py
"""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import geopandas as gpd
import numpy as np
from build_pilot_map import CRS, _layer, accommodation
from check_coast import coast
from check_flood import cells
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy.ndimage import distance_transform_edt
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
HIGH_M, FAR_M, WALK_M, REACH_M, SNAP_M, COLOR = 30, 3000, 1000, 2500, 500, (0, 92, 200)


def roads(to: Transformer) -> tuple[np.ndarray, coo_matrix]:
    """Kavşakların boylam ve enlemi, aralarındaki yol uzunluğu (m). Toprak yollar atlanır."""
    g = json.loads(gzip.decompress((ROOT / "src/saat72/api/yollar.json.gz").read_bytes()))
    at, a, b, m = np.full((g["nodes"], 2), np.nan), [], [], []
    for e in g["edges"]:
        pts = np.cumsum(np.array(e[4]).reshape(-1, 2), 0) / 1e5
        at[e[0]], at[e[1]] = pts[0], pts[-1]
        if not e[2]:
            a.append(e[0])
            b.append(e[1])
            m.append(max(1.0, np.hypot(*np.diff(np.c_[to.transform(*pts.T)], axis=0).T).sum()))
    # aynı iki kavşak arasında birden çok yol varsa kısası
    k = np.lexsort((m, b, a))
    a, b, m = np.array(a)[k], np.array(b)[k], np.array(m)[k]
    first = np.r_[True, (np.diff(a) != 0) | (np.diff(b) != 0)]
    return at, coo_matrix((m[first], (a[first], b[first])), shape=(g["nodes"],) * 2).tocsr()


def main() -> None:
    info = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))
    ready = json.loads((ROOT / "web/src/pilot/hazirlik.json").read_text(encoding="utf-8"))
    m, s, z, d = coast()
    away = distance_transform_edt(~s) * 61.2
    zone = m | s                                                 # kıyı çizgisine denk gelen hücredeki kişi de sayılır
    to = Transformer.from_crs(4326, 32635, always_xy=True)
    look = lambda g, lon, lat: g[cells(np.atleast_1d(lon).astype(float), np.atleast_1d(lat).astype(float), d)]
    high = lambda lon, lat: (look(z, lon, lat) >= HIGH_M) | (look(away, lon, lat) >= FAR_M)

    # her kavşaktan yolla en yakın yüksek kavşak
    at, net = roads(to)
    known = np.flatnonzero(~np.isnan(at[:, 0]) & (np.asarray(net.sum(0)).ravel() + np.asarray(net.sum(1)).ravel() > 0))
    lon, lat = at[known].T
    r, c = cells(lon, lat, d)
    known = known[(r >= 0) & (c >= 0) & (r < z.shape[0]) & (c < z.shape[1])]
    safe = known[high(*at[known].T) & ~look(zone, *at[known].T)]
    km, _, source = dijkstra(net, directed=False, indices=safe, min_only=True, return_predecessors=True)

    places = [p for p in info["places"] if p[5] and p[4]]
    home = cKDTree(np.c_[to.transform([p[2] for p in places], [p[3] for p in places])])
    pts = np.load(ROOT / "data/processed/pilot/hrsl_points.npz")
    lon, lat = Transformer.from_crs(32635, 4326, always_xy=True).transform(*pts["xy"].T)
    r, c = cells(lon, lat, d)
    dist, near = home.query(pts["xy"])
    ok = (dist <= REACH_M) & (r >= 0) & (c >= 0) & (r < m.shape[0]) & (c < m.shape[1])
    ok[ok] &= zone[r[ok], c[ok]]
    xy, n, near = pts["xy"][ok], pts["n"][ok], near[ok]
    off, node = cKDTree(np.c_[to.transform(*at[known].T)]).query(xy)
    node = known[node]
    walk = np.where(off <= SNAP_M, km[node] + off, np.inf)

    # tesislerde konaklayanların alçak kıyıdaki payı (üç büyüklük varsayımının ortalaması)
    dst = _layer("multipolygons").to_crs(CRS)
    dst["geometry"] = dst.make_valid()
    dst = dst[(dst.admin_level == "6") & dst.name.isin([x["name"] for x in info["districts"]])][["name", "geometry"]]
    stay = accommodation(_layer("points").to_crs(CRS), dst)
    g = gpd.GeoSeries(stay.geometry, crs=CRS).to_crs(4326)
    sd, sn = home.query(np.c_[to.transform(g.x, g.y)])
    wet, sn = look(zone, g.x.to_numpy(), g.y.to_numpy()), np.where(sd <= REACH_M, sn, len(places))
    share = np.mean([np.bincount(sn, stay[k] * wet, len(places) + 1)[:-1] / np.maximum(np.bincount(sn, stay[k], len(places) + 1)[:-1], 1e-9) for k in ("equal", "by_type", "by_area")], 0)

    out = {}
    for k, p in enumerate(places):
        q = near == k
        people, guests = float(n[q].sum()), share[k] * p[6][1] if p[6] else 0
        if people < 10 and guests < 20:
            continue
        good, goal = q & np.isfinite(walk), None
        if good.any():
            order = np.argsort(walk[good])
            half = walk[good][order][np.searchsorted(np.cumsum(n[good][order]), n[good].sum() / 2)]
            src = source[node[good]]
            best = max(set(src.tolist()), key=lambda v: n[good][src == v].sum())
            goal = [round(float(at[best, 0]), 5), round(float(at[best, 1]), 5), round(float(half) / 1000, 1)]
        out[f"{p[2]},{p[3]}"] = [round(people), round(float(share[k]), 2), goal, round(float(n[q & (walk > WALK_M)].sum()))]
    alon, alat = (np.array([a[k] for a in ready["areas"]]) for k in (2, 3))
    low, top = look(zone, alon, alat), high(alon, alat)
    fac = {k: [[x[1], x[2]] for x in info["facilities"][k] if look(zone, x[1], x[2])[0]] for k in ("hospital", "fire_station", "school")}
    data = {"places": out, "areas_low": np.flatnonzero(low).tolist(), "areas_high": np.flatnonzero(top & ~low).tolist(), "facilities": fac}
    (ROOT / "web/src/pilot/kiyi.json").write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")

    mask = Image.new("1", m.shape[::-1])
    draw = ImageDraw.Draw(mask)
    for x in info["districts"]:
        for ring in x["rings"]:
            a = np.array(ring, float)
            rr, cc = cells(a[:, 0], a[:, 1], d)
            draw.polygon(list(zip(cc.tolist(), rr.tolist(), strict=True)), fill=1)
    img = Image.fromarray((m & np.array(mask)).astype(np.uint8), "P")
    img.putpalette([0, 0, 0, *COLOR])
    img.save(ROOT / "web/public/pilot/kiyi.png", optimize=True, transparency=0, bits=1)

    name = {f"{p[2]},{p[3]}": p for p in places}
    here = [(k, v) for k, v in out.items() if name[k][4] == "Fethiye"]
    print("Fethiye: alçak kıyıda", sum(v[0] for _, v in here), "kişi; yüksek yere 1 km'den uzak", sum(v[3] for _, v in here), "| alan: alçakta", int(low.sum()), "yüksekte", len(data["areas_high"]))
    for k, v in sorted(here, key=lambda x: -x[1][0]):
        print(" ", name[k][0], v, name[k][6])
    print({k: len(v) for k, v in fac.items()}, len(out), "yer", (ROOT / "web/public/pilot/kiyi.png").stat().st_size // 1000, "kB")


if __name__ == "__main__":
    main()
