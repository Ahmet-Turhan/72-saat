"""Yumuşak ova zemini araziden bulunabilir mi? Eğimden tahmin, yayımlanmış jeoloji haritasına karşı sınanır.

Tahmin: 300 m'lik alanda ortalama eğimi %5'in altında olan yer. Sınır, eğimden zemin sınıfı çıkaran Wald ve Allen (2007)
tablosundan (aktif bölge, Vs30 < 360 m/sn); bu veriye göre ayarlanmadı. 0,25 km²'den küçük parçalar atılır.
Sınav verisi: Işık vd. (2016) Şekil 1, Fethiye ovası ve çevresi. Renkli birimler kaya, gri ve beyaz birimler genç çökel
(alüvyon, yelpaze, yamaç molozu). Şekil repoda yoktur (data/raw/fethiye_hazirlik/jeoloji_sekil1.png).
Önceden konan kural: genç çökelin en az %80'i işaretli, kayanın en çok %20'si işaretli.
Kullanım: PYTHONPATH=scripts python scripts/check_ground.py
"""

from __future__ import annotations

import csv
from pathlib import Path

import numpy as np
from build_drainage import dem
from check_flood import cells
from PIL import Image
from scipy.ndimage import label, uniform_filter

ROOT = Path(__file__).resolve().parents[1]
FIG = ROOT / "data/raw/fethiye_hazirlik/jeoloji_sekil1.png"
SLOPE, WINDOW, MIN_CELLS, CELL_M = 0.05, 5, 67, 61.3


def soft() -> tuple[np.ndarray, np.ndarray, dict]:
    """Yumuşak zemin maskesi, yükseklik ve ızgaranın köşesi (check_flood.cells ile kullanılır)."""
    z, x0, y0 = dem()
    gy, gx = np.gradient(uniform_filter(np.maximum(z, 0), WINDOW), CELL_M)
    m = (np.hypot(gx, gy) < SLOPE) & (z > 0)
    parts, _ = label(m)
    size = np.bincount(parts.ravel())
    size[0] = 0
    return size[parts] >= MIN_CELLS, z, {"x0": x0, "y0": y0}


def figure_points() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Şekilden yaklaşık 100 m arayla nokta: boylam, enlem, kaya mı. Kenar çizgisine yakın, karışık yerler atlanır."""
    a = np.array(Image.open(FIG).convert("RGB")).astype(int)
    lon, lat, rock = [], [], []
    for y in range(65, 1285, 10):
        for x in range(155, 1445, 10):
            w = a[y - 9:y + 10, x - 9:x + 10].reshape(-1, 3)
            c = ((w.max(1) - w.min(1)) > 45).mean()
            if 0.15 < c < 0.7:
                continue
            lon.append(29 + 7 / 60 + ((x - 585) - 0.0222 * (y - 48)) / 146.2 / 60)
            lat.append(36 + 38 / 60 - ((y - 787) + 0.0222 * (x - 140)) / 181.3 / 60)
            rock.append(c >= 0.7)
    return np.array(lon), np.array(lat), np.array(rock)


def main() -> None:
    m, z, d = soft()
    lon, lat, rock = figure_points()
    r, c = cells(lon, lat, d)
    land = z[r, c] > 1
    hit = m[r, c]
    young, stone = hit[land & ~rock].mean(), hit[land & rock].mean()
    print(f"genç çökel {int((land & ~rock).sum())} nokta, işaretli {young:.0%}; kaya {int((land & rock).sum())} nokta, işaretli {stone:.0%}")
    print("KURAL:", "geçti" if young >= 0.8 and stone <= 0.2 else "geçmedi", f"(genç çökel >= %80, kaya <= %20); kaya denip denize düşen {int((rock & ~land).sum())}")
    b = list(csv.DictReader((ROOT / "data/reference/fethiye_boreholes.csv").open(encoding="utf-8")))
    r, c = cells(np.array([float(x["lon"]) for x in b]), np.array([float(x["lat"]) for x in b]), d)
    print("sondaj noktaları:", int(m[r, c].sum()), "/", len(b), "işaretli; denizde:", int((z[r, c] <= 0).sum()))


if __name__ == "__main__":
    main()
