"""Konaklayan tahmininin sınaması: harita, resmî ilçe toplamı bilinmeseydi ilçe paylarını ne kadar doğru verirdi?

Kullanım: python -I scripts/check_visitors.py  →  reports/visitor_shares.csv
"""

from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).parent))
from build_pilot_map import CRS, ROOT, STAYS, _layer, accommodation

if __name__ == "__main__":
    p, m = _layer("points").to_crs(CRS), _layer("multipolygons").to_crs(CRS)
    m["geometry"] = m.make_valid()
    prov = m[(m.admin_level == "4") & (m.name == "Muğla")].geometry.iloc[0]
    dist = m[(m.admin_level == "6") & m.representative_point().within(prov) & (m.name != "Kara Ada")][["name", "geometry"]]
    s, t = accommodation(p, dist), pd.read_csv(STAYS).query("scope == 'district'").set_index("name").nights
    out = pd.DataFrame({"official": t / t.sum(), **{k: s.groupby("district")[k].sum() / s[k].sum() for k in ("equal", "by_type", "by_area")}}).fillna(0)
    (out * 100).round(1).rename_axis("district").to_csv(ROOT / "reports/visitor_shares.csv", lineterminator="\n")
    print((out * 100).round(1))
    print("yanlış ilçeye düşen pay (%):", {k: round(float(50 * (out[k] - out.official).abs().sum()), 1) for k in out.columns[1:]})
