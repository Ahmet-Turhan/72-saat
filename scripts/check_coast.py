"""Kıyı sınavı: "alçak kıyı" ölçüsü, hesaplanmış tsunami su basma alanını kapsıyor mu?

Ölçü (sınavdan önce kondu): denizden en çok 10 m yüksek, kıyıya en çok 2 km uzak ve denize alçak yerden bağlı kara.
10 m: çalışmadaki 3,5 m dalga + arazi verisinin birkaç metrelik hatası. 2 km: aynı çalışmadaki 1 km'nin iki katı.
Karşılaştırma: Yavuz ve ark. (2022), Şekil 11, doi 10.5194/nhess-22-3725-2022, CC BY 4.0. O harita kasabanın güney kıyısını içermiyor.
Önceden konan kural: hesaplanan alanın en az %95'i ölçünün içinde olacak ve ölçü aynı kıyıda onun en çok 3 katı yer kaplayacak.
Kullanım: PYTHONPATH=scripts python scripts/check_coast.py  (şekil: data/raw/fethiye_hazirlik/yavuz2022_sekil11.png)
"""

from __future__ import annotations

from pathlib import Path

import geopandas as gpd
import numpy as np
from build_basemap import sea
from build_drainage import dem
from check_flood import cells
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy.ndimage import (
    binary_closing,
    binary_dilation,
    binary_opening,
    distance_transform_edt,
    label,
)

ROOT = Path(__file__).resolve().parents[1]
HEIGHT_M, INLAND_M = 10, 2000
# Şekil: TM30 izdüşümü, 10 m/piksel; 29°10' D ile 36°40' K'nin kesiştiği piksel (çerçevedeki işaretlerden)
FIG, ANCHOR, M_PX, FRAME = ROOT / "data/raw/fethiye_hazirlik/yavuz2022_sekil11.png", (1233, 503), 10.0, (46, 1074, 46, 1434)


def water(z: np.ndarray, d: dict) -> np.ndarray:
    """Deniz hücreleri: açık haritanın kıyı çizgisinden."""
    folder = ROOT / "data/processed/pilot"
    ln, shore = gpd.read_file(folder / "mugla_lines.gpkg", where="other_tags LIKE '%coastline%'"), gpd.read_file(folder / "mugla_shore.gpkg", where="natural = 'coastline'")
    salt = sea(ln.geometry, shore.geometry)
    img = Image.new("1", z.shape[::-1])
    draw = ImageDraw.Draw(img)
    px = lambda ring: list(zip(*[v.tolist() for v in cells(*np.array(ring.coords)[:, :2].T, d)[::-1]], strict=True))
    for g in getattr(salt, "geoms", [salt]):
        draw.polygon(px(g.exterior), fill=1)
        for hole in g.interiors:
            draw.polygon(px(hole), fill=0)
    return np.array(img)


def coast(height: float = HEIGHT_M, inland: float = INLAND_M) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict]:
    """Alçak kıyı maskesi, deniz, yükseklik ve ızgaranın köşesi (check_flood.cells ile kullanılır)."""
    z, x0, y0 = dem()
    d = {"x0": x0, "y0": y0}
    s = water(z, d)
    size = 40075017 / (2 ** 12 * 128) * np.cos(np.radians(36.9))              # hücre kenarı, m
    m = ~s & (z <= height) & (distance_transform_edt(~s) * size <= inland)
    parts, _ = label(m | s, np.ones((3, 3)))
    ids = np.unique(parts[s])
    return m & np.isin(parts, ids), s, z, d


def flooded() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Şekildeki her piksel için boylam, enlem, su basmış mı. İnce dere çizgileri açma işlemiyle düşer."""
    r0, r1, c0, c1 = FRAME
    a = np.array(Image.open(FIG).convert("HSV")).astype(float)[r0:r1, c0:c1]
    hue, sat, val = a[..., 0] * 360 / 255, a[..., 1] / 255, a[..., 2] / 255
    wet = binary_opening(binary_closing((hue > 48) & (hue < 215) & (sat > 0.2) & (val > 0.55), iterations=2), iterations=4)
    parts, _ = label(binary_dilation(wet, iterations=3))
    n = np.bincount(parts[wet], minlength=parts.max() + 1)
    n[0] = 0
    wet &= n[parts] >= 3000
    to = Transformer.from_crs(4326, 5254, always_xy=True)
    e, nn = to.transform(29 + 1 / 6, 36 + 2 / 3)
    y, x = np.mgrid[r0:r1, c0:c1]
    lon, lat = Transformer.from_crs(5254, 4326, always_xy=True).transform(e + (x - ANCHOR[0]) * M_PX, nn - (y - ANCHOR[1]) * M_PX)
    return lon, lat, wet


def main() -> None:
    m, s, z, d = coast()
    lon, lat, wet = flooded()
    r, c = cells(lon, lat, d)
    land = ~s[r, c]
    end = np.flatnonzero(wet.any(1)).max()                    # güneyde hesap alanı burada bitiyor
    parts, _ = label(land)
    main_land = parts == np.bincount(parts[wet & land]).argmax()   # adalar sayılmaz
    same = main_land & (np.arange(len(wet))[:, None] <= end)
    wet &= same
    zone = m[r, c] & same
    got, ratio = zone[wet].mean(), zone.sum() / wet.sum()
    print(f"hesaplanan {wet.sum() * M_PX**2 / 1e6:.1f} km², içinde kalan %{got * 100:.1f}, ölçü {zone.sum() * M_PX**2 / 1e6:.1f} km² = {ratio:.1f} kat", "GEÇTİ" if got >= 0.95 and ratio <= 3 else "GEÇMEDİ")
    far = distance_transform_edt(~s)[r, c] * 61.2
    print(f"hesaplanan alanda yükseklik: ortanca {np.median(z[r, c][wet]):.1f} m, %95'i {np.percentile(z[r, c][wet], 95):.1f} m altında; kıyıya en çok {far[wet].max():.0f} m")


if __name__ == "__main__":
    main()
