"""Hücre katmanının EMS hasar dağılımıyla tutarlılığı.

Her hücre için EMS'de hasarlı (Damaged + Destroyed) yapı sayısı (poligon/nokta temsil noktası hücrede) hesaplanır;
ön tahmin (priority_pre), hasar sonrası öncelik (priority), beklenen hasarlı taban alanı / bina sayısı ve
yalnız bina yoğunluğu (footprint_m2)
ile Spearman sıra korelasyonu ve "EMS hasarının ilk %10 hücrede yakalanan payı" raporlanır.
Not: EMS de hasar katmanının değerlendirme referansıdır; bu bir tutarlılık kontrolüdür, bağımsız doğrulama değildir.
Çıktı: reports/priority_vs_ems.csv
Kullanım: uv run python -I scripts/priority_vs_ems.py
"""

from __future__ import annotations

import sys
from pathlib import Path

import geopandas as gpd
import pandas as pd
from scipy.stats import spearmanr

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from build_priority import cell_key
from footprint_coverage import REGIONS, ems_buildings

from saat72.regions import area

CELL = 250


def capture(score: pd.Series, target: pd.Series, share: float = 0.1) -> float:
    """En yüksek skorlu hücrelerin (ilk %share) EMS hasarlı yapıların ne kadarını içerdiği."""
    n = max(1, int(len(score) * share))
    top = score.sort_values(ascending=False).index[:n]
    return float(target.loc[top].sum() / max(target.sum(), 1))


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    rows = []
    for aoi, region in REGIONS.items():
        g = gpd.read_file(ROOT / f"data/processed/priority/{region}_cells.geojson")
        g = g[g.n_buildings > 0].set_index("cell_id")
        e = ems_buildings(aoi)
        e = e[e.damage_gra.isin(["Damaged", "Destroyed"])].to_crs(area(region).crs)
        p = e.geometry.representative_point()
        dmg = pd.Series(1, index=cell_key(p.x.to_numpy(), p.y.to_numpy(), CELL)).groupby(level=0).sum()
        g["ems_damaged"] = dmg.reindex(g.index).fillna(0)
        for col in ("priority_pre", "priority", "exp_damaged_m2", "exp_damaged", "footprint_m2"):
            rows.append({"region": region, "score": col, "cells": len(g), "ems_damaged": int(g.ems_damaged.sum()),
                         "spearman": round(float(spearmanr(g[col], g.ems_damaged).statistic), 3),
                         "top10pct_capture": round(capture(g[col], g.ems_damaged), 3),
                         "random_expectation": 0.1})
    df = pd.DataFrame(rows)
    df.to_csv(ROOT / "reports/priority_vs_ems.csv", index=False)
    print(df.pivot_table(index="region", columns="score", values=["spearman", "top10pct_capture"]).round(3).to_string())


if __name__ == "__main__":
    main()
