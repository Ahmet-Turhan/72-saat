"""Sel masasındaki tahmin katmanı: dereye yakın alçak yer. Harita resmi ve yerleşim başına orada oturan kişi.

Ölçü scripts/check_flood.py ile aynı: en az 5 km² su toplayan dereye göre en çok 8 m yüksek yer. Sınavı geçemedi (D-042):
sel haritası değildir, ekranda isabet oranıyla birlikte ve arama sırasını değiştirmeden gösterilir (D-044).
Resmî toplanma alanlarından dere yanında alçakta kalanlar da (bir hücre pay ile, yaklaşık 60 m) yazılır.
Çıktı: web/public/pilot/alcak.png, web/src/pilot/alcak.json, web/src/pilot/alcak-alan.json. Kullanım: PYTHONPATH=scripts python scripts/build_lowland.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from check_flood import cells
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy.ndimage import binary_dilation
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
AREA, HEIGHT, REACH_M = 5, 8, 2500
COLOR = (122, 72, 200)


def main() -> None:
    d = np.load(ROOT / "data/processed/pilot/drainage.npz")
    info = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))
    low = (d[f"hand_{AREA}"] <= HEIGHT) & (d[f"size_{AREA}"] > 0)
    places = [p for p in info["places"] if p[5] and p[4]]
    pts = np.load(ROOT / "data/processed/pilot/hrsl_points.npz")
    lon, lat = Transformer.from_crs(32635, 4326, always_xy=True).transform(*pts["xy"].T)
    to = Transformer.from_crs(4326, 32635, always_xy=True)
    dist, near = cKDTree(np.c_[to.transform([p[2] for p in places], [p[3] for p in places])]).query(pts["xy"])
    r, c = cells(lon, lat, d)
    ok = (dist <= REACH_M) & (r >= 0) & (c >= 0) & (r < low.shape[0]) & (c < low.shape[1])
    n = np.bincount(near[ok], pts["n"][ok] * low[r[ok], c[ok]], len(places))
    out = {f"{p[2]},{p[3]}": round(v) for p, v in zip(places, n, strict=True) if v >= 10}
    (ROOT / "web/src/pilot/alcak.json").write_text(json.dumps(out, separators=(",", ":")) + "\n", encoding="utf-8")
    areas = json.loads((ROOT / "web/src/pilot/hazirlik.json").read_text(encoding="utf-8"))["areas"]
    rr, cc = cells(np.array([a[2] for a in areas], float), np.array([a[3] for a in areas], float), d)
    wet = np.flatnonzero(binary_dilation(low, np.ones((3, 3)))[rr, cc]).tolist()
    (ROOT / "web/src/pilot/alcak-alan.json").write_text(json.dumps(wet, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(wet)} / {len(areas)} toplanma alanı dere yanında alçakta")
    # resim: yalnız Muğla ilçelerinin içi
    mask = Image.new("1", low.shape[::-1])
    draw = ImageDraw.Draw(mask)
    for x in info["districts"]:
        for ring in x["rings"]:
            a = np.array(ring, float)
            rr, cc = cells(a[:, 0], a[:, 1], d)
            draw.polygon(list(zip(cc.tolist(), rr.tolist(), strict=True)), fill=1)
    img = Image.fromarray((low & np.array(mask)).astype(np.uint8), "P")
    img.putpalette([0, 0, 0, *COLOR])
    img.save(ROOT / "web/public/pilot/alcak.png", optimize=True, transparency=0, bits=1)
    size = 2 ** 12 * 128
    lon_of = lambda px: px / size * 360 - 180
    lat_of = lambda py: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * py / size))))
    x0, y0 = int(d["x0"]) * 128, int(d["y0"]) * 128
    print("köşeler (batı, güney, doğu, kuzey):", [round(v, 6) for v in (lon_of(x0), lat_of(y0 + low.shape[0]), lon_of(x0 + low.shape[1]), lat_of(y0))])
    print(len(out), "yer;", (ROOT / "web/public/pilot/alcak.png").stat().st_size // 1000, "kB;", {p[0]: round(v) for p, v in zip(places, n, strict=True) if p[0] in ("Çiftlik", "Kargı", "Karagedik", "Tuzla")})


if __name__ == "__main__":
    main()
