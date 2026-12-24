"""Demo veri paketi: panel verisini (data/panel) zip'ler veya GitHub Release'ten indirir.

  python scripts/demo_data.py get    # indir + doğrula + data/panel'e aç (sadece standart kütüphane)
  python scripts/demo_data.py pack   # dist/saat72-demo-data.zip + .sha256 üret
"""

from __future__ import annotations

import argparse
import hashlib
import io
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PANEL = ROOT / "data/panel"
NAME = "saat72-demo-data.zip"
TAG = "demo-data-v7"
URL = f"https://github.com/Ahmet-Turhan/72-saat/releases/download/{TAG}/{NAME}"
MAX_BYTES = 200 * 2**20

NOTICE = """72 saat – demo data package

Derived, precomputed panel data for four areas affected by the 6 February 2023
Kahramanmaras earthquakes, four 2021 wildfires in Mugla and two drill scenarios in
Fethiye (marked as scenarios; not real events). Contents are derived from:
- Maxar Open Data (CC BY-NC 4.0) - building damage estimates from imagery
- Microsoft Global ML Building Footprints (ODbL) - building outlines
- Copernicus EMS EMSR648 (c) European Union, Copernicus Emergency Management Service
- USGS ShakeMap (public domain) - shaking intensity
- Meta High Resolution Settlement Layer (CC BY 4.0) - population
- OpenStreetMap contributors (ODbL) - roads, water sources, offline base map of Mugla (altlik.db)
- Overture Maps Foundation, places, release 2026-12-16.0 - business and place names in altlik.db:
  CDLA-Permissive-2.0 (https://cdla.dev/permissive-2-0/), some records Apache-2.0
  (https://www.apache.org/licenses/LICENSE-2.0); sources: https://docs.overturemaps.org/attribution/
- Microsoft GlobalMLBuildingFootprints (ODbL) - buildings around Fethiye in altlik.db
- (c) ESA WorldCover project 2021 (CC BY 4.0) - detailed land cover around Fethiye in altlik.db
- Mapzen/AWS Terrain Tiles - terrain heights in altlik.db; sources and credits:
  https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- EFFIS burnt areas, European Commission JRC (CC BY 4.0) - wildfire perimeters
- NASA FIRMS (LANCE / ESDIS), VIIRS and MODIS active fire data - fire progression
- Contains modified Copernicus Sentinel data 2021 - burned area
- USGS ShakeMap Atlas (public domain) - 1957 Fethiye earthquake scenario shaking
- (c) ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by
  ESA WorldCover consortium (CC BY 4.0) - burnable land for the wildfire scenario

Because of the NC term of the imagery licence, this package may be used for
non-commercial purposes only. Simulated drone, team and aircraft plans are model
output, not records of a real operation.
"""


def pack() -> None:
    files = sorted([*PANEL.rglob("*.json"), *PANEL.glob("altlik.db")])
    if not files:
        sys.exit("data/panel boş: önce scripts/export_panel.py çalıştır")
    out = ROOT / "dist" / NAME
    out.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.writestr("NOTICE.txt", NOTICE)
        for f in files:
            z.write(f, f.relative_to(PANEL).as_posix())
    digest = hashlib.sha256(out.read_bytes()).hexdigest()
    (out.parent / f"{NAME}.sha256").write_text(f"{digest}  {NAME}\n", encoding="utf-8")
    print(f"{out}  {out.stat().st_size / 2**20:.1f} MB  sha256 {digest}")


def _safe_extract(z: zipfile.ZipFile, dest: Path) -> None:
    # zip içinden hedef klasör dışına yazmayı engelle
    root = dest.resolve()
    for m in z.infolist():
        target = (dest / m.filename).resolve()
        if root not in target.parents and target != root:
            sys.exit(f"geçersiz yol: {m.filename}")
    z.extractall(dest)


def get(url: str) -> None:
    def fetch(u: str, limit: int) -> bytes:
        with urllib.request.urlopen(u, timeout=60) as r:
            data = r.read(limit + 1)
        if len(data) > limit:
            sys.exit("dosya beklenenden büyük")
        return data

    expected = fetch(url + ".sha256", 1024).split()[0].decode()
    data = fetch(url, MAX_BYTES)
    if hashlib.sha256(data).hexdigest() != expected:
        sys.exit("SHA-256 uyuşmuyor, dosya bozuk veya değişmiş")
    PANEL.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        _safe_extract(z, PANEL)
    print(f"tamam: {PANEL} ({len(data) / 2**20:.1f} MB, sha256 doğrulandı)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["get", "pack"])
    ap.add_argument("--url", default=URL)
    a = ap.parse_args()
    pack() if a.cmd == "pack" else get(a.url)
