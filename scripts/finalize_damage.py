"""Hasar katmanını son hâline getirir: Türkiye'ye uyarlanmış karar eşiği + ikili karar sütunu.

Eşik: üç ana bölgenin (İslahiye, Antakya, Osmaniye) EMS poligonlarında alan ağırlıklı hasar skoru üzerinden
ikili F1'i en yükselten değer (bölge dışı doğrulaması eval_ems.py'de ayrıca raporlanır).
Tek binalık poligonlarda alan ağırlıklı skor = binanın p(ağır)+p(yıkılmış) olduğu için eşik bina bazında uygulanır.
Çıktı: models/damage/<run>/decision_threshold.json; data/processed/damage/<bölge>_microsoft.geojson'a
p_damaged ve damaged sütunları eklenir.
Kullanım: uv run python -I scripts/finalize_damage.py [--run resnet34]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import geopandas as gpd
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from eval_ems import HEADLINE, best_threshold
from footprint_coverage import REGIONS


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="resnet34")
    args = ap.parse_args()
    poly = pd.read_csv(ROOT / "reports/ems_polygons_microsoft.csv")
    head = poly[poly.region.isin(HEADLINE)]
    t = best_threshold(head.ems.to_numpy() >= 2, head.area_score.to_numpy())
    info = {"threshold_p_damaged": round(t, 4), "score": "p_major + p_destroyed",
            "fitted_on": "EMS polygons (area-weighted score) in " + ", ".join(HEADLINE),
            "xbd_argmax_equivalent": "none (argmax of 4 calibrated classes)"}
    (ROOT / "models/damage" / args.run / "decision_threshold.json").write_text(json.dumps(info, indent=1))
    print(f"eşik = {t:.4f}")
    for region in REGIONS.values():
        f = ROOT / f"data/processed/damage/{region}_microsoft.geojson"
        g = gpd.read_file(f)
        g["p_damaged"] = (g.p_major + g.p_destroyed).round(4)
        g["damaged"] = g.p_damaged >= t
        g.to_file(f, driver="GeoJSON")
        print(f"{region}: {int(g.damaged.sum())}/{len(g)} bina hasarlı (ağır/yıkılmış) kararı")


if __name__ == "__main__":
    main()
