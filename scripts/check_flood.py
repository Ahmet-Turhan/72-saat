"""Sel sınavı: "dere yanındaki alçak yer" ölçüsü, gerçekten su basan yerleşimleri ayırıyor mu?

Ölçü: yerleşimdeki nüfusun, aşağı akış yolundaki dereye göre en çok H metre yüksekte oturan bölümü (scripts/build_drainage.py).
Ayar: DSİ 2010 taşkın planındaki Eşen Çayı yerleşimleri, yalnız Seydikemer içinde. Sınama: 2018-2026 sellerinde adı geçen yerler,
Seydikemer dışındaki ilçelerde (data/reference/mugla_floods.csv).
Önceden konan kural: su basan yerlerin en az %80'i işaretlenecek, bütün yerleşimlerin en çok %40'ı işaretlenecek ve sıralama
"kalabalık yer" ile "alçak yer" sıralamalarını en az 0,05 AUC geçecek.
Not: haberde adı geçmeyen yer "su basmadı" demek değildir; haberler kalabalık yerleri daha çok yazar.
Kullanım: PYTHONPATH=scripts python scripts/check_flood.py  (çıktı: reports/flood_check.csv)
"""

from __future__ import annotations

import csv
import json
import math
from pathlib import Path

import numpy as np
from pyproj import Transformer
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
AREAS, HEIGHTS = (0.5, 2, 5, 20), (2, 3, 5, 8)
SHARES, COUNTS = (0.1, 0.2, 0.3, 0.5), (50, 100, 200, 400)


def cells(lon: np.ndarray, lat: np.ndarray, d) -> tuple[np.ndarray, np.ndarray]:
    """Boylam ve enlemden akış ızgarasının satırı ve sütunu (Web Mercator, z12 / 2)."""
    n = 2 ** 12 * 128
    x = (lon + 180) / 360 * n - int(d["x0"]) * 128
    y = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n - int(d["y0"]) * 128
    return y.astype(int), x.astype(int)


def auc(score: np.ndarray, pos: np.ndarray) -> float:
    a, b = score[pos], score[~pos]
    return float(((a[:, None] > b).mean() + (a[:, None] >= b).mean()) / 2)


def main() -> None:
    d = np.load(ROOT / "data/processed/pilot/drainage.npz")
    places = [p for p in json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))["places"] if p[5] and p[4]]
    pts = np.load(ROOT / "data/processed/pilot/hrsl_points.npz")
    lon, lat = Transformer.from_crs(32635, 4326, always_xy=True).transform(*pts["xy"].T)
    to = Transformer.from_crs(4326, 32635, always_xy=True)
    dist, near = cKDTree(np.c_[to.transform([p[2] for p in places], [p[3] for p in places])]).query(pts["xy"])
    r, c = cells(lon, lat, d)
    ok = (dist <= 2500) & (r >= 0) & (c >= 0) & (r < d["acc"].shape[0]) & (c < d["acc"].shape[1])
    near, n, r, c = near[ok], pts["n"][ok], r[ok], c[ok]
    total = np.bincount(near, n, len(places))
    ref = list(csv.DictReader((ROOT / "data/reference/mugla_floods.csv").open(encoding="utf-8")))
    hit = {u: {(q["name"], q["district"]) for q in ref if q["use"] == u} for u in ("tune", "test")}
    size = np.array([p[5] for p in places], float)
    pos = {u: np.zeros(len(places), bool) for u in hit}
    for u, s in hit.items():                                  # aynı adlı iki yerden büyük olanı
        for key in s:
            k = [i for i, p in enumerate(places) if (p[0], p[4]) == key]
            if not k:
                print("haritada yok:", key)
                continue
            pos[u][max(k, key=lambda i: size[i])] = True
    sey = np.array([p[4] == "Seydikemer" for p in places])
    low, out = {}, []
    for a in AREAS:
        hand = d[f"hand_{a}"][r, c]
        for h in HEIGHTS:
            low[a, h] = np.bincount(near, n * (hand <= h), len(places))
    # ayar: en yüksek (yakalanan - işaretlenen) farkı, yalnız Seydikemer
    best = None
    for (a, h), v in low.items():
        share = v / np.maximum(total, 1)
        for kind, cuts, val in (("oran", SHARES, share), ("kişi", COUNTS, v)):
            for cut in cuts:
                f = val >= cut
                got, all_ = f[sey & pos["tune"]].mean(), f[sey].mean()
                if all_ <= 0.5 and (best is None or got - all_ > best[0]):
                    best = (got - all_, a, h, kind, cut, got, all_)
    _, a, h, kind, cut, got, all_ = best
    print(f"ayar: toplama alanı ≥ {a} km², yükseklik ≤ {h} m, {kind} ≥ {cut} → DSİ yerleri %{got * 100:.0f}, işaretli yer %{all_ * 100:.0f} ({int((sey & pos['tune']).sum())} yer)")
    val = low[a, h] / np.maximum(total, 1) if kind == "oran" else low[a, h]
    t = ~sey
    p, flag = pos["test"][t], val[t] >= cut
    elev = np.array([0.0] * len(places))
    con = d["acc"]                                            # yükseklik: akış ızgarasıyla aynı karolardan
    from build_drainage import dem
    z = dem()[0]
    elev = np.bincount(near, n * z[r, c], len(places)) / np.maximum(total, 1)
    scores = {"ölçü": val[t], "kalabalık": size[t], "alçak": -elev[t], "alçakta oturan kişi": low[a, h][t], "alçakta oturan oranı": (low[a, h] / np.maximum(total, 1))[t]}
    scores["işaretli olan önce, sonra kalabalık"] = flag * 1e7 + size[t]
    for e in (0.25, 0.5, 1):                                  # kişi sayısı, alçakta oturan oranıyla artırılırsa
        scores[f"kalabalık x (1 + {e} x oran)"] = size[t] * (1 + e * (low[a, h] / np.maximum(total, 1))[t])
    res = {k: auc(v, p) for k, v in scores.items()}
    print(f"sınama: {int(p.sum())} yerin %{flag[p].mean() * 100:.0f}'i işaretli, bütün yerlerin %{flag.mean() * 100:.0f}'i işaretli;", {k: round(v, 2) for k, v in res.items()})
    passed = flag[p].mean() >= 0.8 and flag.mean() <= 0.4 and res["ölçü"] >= max(res["kalabalık"], res["alçak"]) + 0.05
    print("SONUÇ:", "geçti" if passed else "geçmedi", "| ızgara", con.shape)
    for i in np.flatnonzero(pos["test"] | pos["tune"]):
        q = places[i]
        out.append([q[0], q[4], "tune" if pos["tune"][i] else "test", q[5], round(elev[i]), round(low[a, h][i]), round(low[a, h][i] / max(total[i], 1), 2), int(val[i] >= cut)])
        if pos["test"][i] and val[i] < cut:
            print("kaçan:", out[-1])
    with (ROOT / "reports/flood_check.csv").open("w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["name", "district", "use", "people", "elevation_m", "people_low", "share_low", "flagged"], *out])


if __name__ == "__main__":
    main()
