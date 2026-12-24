"""Aynı ayarla farklı tohumlarla eğitilmiş hasar modellerinin olasılık ortalaması (tohum topluluğu).

Türkiye: her modelin bina olasılıkları (<bölge>_microsoft_<model>.geojson, repredict_turkey.py) ortalanır →
data/processed/damage/<bölge>_microsoft_<ad>.geojson (eval_ems.py --run <ad> ile değerlendirilir).
xBD: test_probs.npy ortalaması → models/damage/<ad>/metrics.json. Ek sütun `disagreement`: modellerin
p(ağır)+p(yıkılmış) değerlerinin standart sapması (tohumlar arası anlaşmazlık).
Kullanım: uv run python -I scripts/ensemble_damage.py --runs resnet34 r0_s73 r0_s74 r0_s75 r0_s76 --name ens5
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from footprint_coverage import REGIONS
from infer_turkey import CLASSES
from train_damage import ece

from saat72.damage.metrics import summary

DMG = ROOT / "data/processed/damage"
P_COLS = ["p_" + c.split("-")[0] for c in CLASSES]


def region_file(region: str, run: str) -> Path:
    return DMG / f"{region}_microsoft_{run}.geojson"


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", nargs="+", required=True)
    ap.add_argument("--name", required=True)
    args = ap.parse_args()
    for region in REGIONS.values():
        gs = [gpd.read_file(region_file(region, r)).set_index("building_id").sort_index() for r in args.runs]
        P = np.stack([g[P_COLS].to_numpy() for g in gs])  # (model, bina, sınıf)
        g = gs[0].copy()
        m = P.mean(0)
        for k, c in enumerate(P_COLS):
            g[c] = m[:, k].round(4)
        g["pred"] = [CLASSES[k] for k in m.argmax(1)]
        g["confidence"] = m.max(1).round(4)
        g["entropy"] = (-(m * np.log(m + 1e-9)).sum(1) / np.log(4)).round(4)
        g["disagreement"] = (P[:, :, 2] + P[:, :, 3]).std(0).round(4)
        g = g.drop(columns=[c for c in ("p_damaged", "damaged") if c in g])  # eşik kararı finalize adımında
        out = DMG / f"{region}_microsoft_{args.name}.geojson"
        g.reset_index().to_file(out, driver="GeoJSON")
        print(f"{region}: {len(g)} bina; dağılım {g.pred.value_counts().to_dict()}; "
              f"anlaşmazlık medyan {g.disagreement.median():.3f}", flush=True)

    # xBD test: olasılık ortalaması
    meta = pd.concat([pd.read_parquet(p) for p in sorted((ROOT / "data/processed/xbd").glob("*.parquet"))],
                     ignore_index=True)
    test = meta.split.to_numpy() == "test"
    y = meta.cls.to_numpy()[test] - 1
    pt = np.mean([np.load(ROOT / "models/damage" / r / "test_probs.npy") for r in args.runs], axis=0)
    res = {"runs": args.runs, "test_building": summary(y, pt.argmax(1)),
           "test_pixel": summary(y, pt.argmax(1), weight=meta.area.to_numpy()[test]), "test_ece": ece(pt, y)}
    out = ROOT / "models/damage" / args.name
    out.mkdir(parents=True, exist_ok=True)
    (out / "metrics.json").write_text(json.dumps(res, indent=1))
    np.save(out / "test_probs.npy", pt)
    print("xBD test macro-F1", res["test_building"]["macro_f1"], "piksel harmonik F1", res["test_pixel"]["harmonic_f1"], "ECE", round(res["test_ece"], 4))


if __name__ == "__main__":
    main()
