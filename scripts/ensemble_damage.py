"""Aynı ayarla farklı tohumlarla eğitilmiş hasar modellerinin olasılık ortalaması (tohum topluluğu).

Türkiye: her modelin bina olasılıkları (<bölge>_microsoft_<model>.geojson, repredict_turkey.py) ortalanır →
data/processed/damage/<bölge>_microsoft_<ad>.geojson (eval_ems.py --run <ad> ile değerlendirilir).
xBD: test_probs.npy ortalaması → models/damage/<ad>/metrics.json. Ek sütun `disagreement`: modellerin
p(ağır)+p(yıkılmış) değerlerinin standart sapması (tohumlar arası anlaşmazlık).
--calibrate: ortalamanın logaritmasına tek sıcaklık, xBD doğrulama kümesinde NLL ile (D-026); üyelerin doğrulama
olasılıkları models/damage/<model>/val_probs.npy olarak önbelleğe alınır (GPU gerekir).
Kullanım: uv run python -I scripts/ensemble_damage.py --runs resnet34 r0_s73 r0_s74 r0_s75 r0_s76 --name ens5c --calibrate
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from footprint_coverage import REGIONS
from infer_turkey import CLASSES
from train_damage import DATA, ece, predict_logits

from saat72.damage.metrics import summary
from saat72.damage.model import SiameseDamageNet

DMG = ROOT / "data/processed/damage"
MODELS = ROOT / "models/damage"
P_COLS = ["p_" + c.split("-")[0] for c in CLASSES]


def region_file(region: str, run: str) -> Path:
    return DMG / f"{region}_microsoft_{run}.geojson"


def xbd_meta() -> pd.DataFrame:
    return pd.concat([pd.read_parquet(p) for p in sorted(DATA.glob("*.parquet"))], ignore_index=True)


def val_probs(runs: list[str]) -> np.ndarray:
    """Üyelerin xBD doğrulama olasılıkları (kendi sıcaklıklarıyla); yalnız doğrulama kesitleri belleğe alınır."""
    need = [r for r in runs if not (MODELS / r / "val_probs.npy").exists()]
    if need:
        xs = []
        for p in sorted(DATA.glob("*.parquet")):
            v = np.flatnonzero(pd.read_parquet(p).split.to_numpy() == "val")
            xs.append(np.load(p.with_suffix(".npy"), mmap_mode="r")[v])
        X = torch.from_numpy(np.concatenate(xs))
        idx = np.arange(len(X))
        for r in need:
            ck = torch.load(MODELS / r / "best.pt")
            model = SiameseDamageNet(ck["backbone"], pretrained=False).cuda().eval()
            model.load_state_dict(ck["model"])
            T = json.loads((MODELS / r / "temperature.json").read_text())["temperature"]
            pv = torch.softmax(predict_logits(model, X, idx) / T, 1).cpu().numpy()
            np.save(MODELS / r / "val_probs.npy", pv)
            print(f"{r}: doğrulama olasılıkları ({len(pv)})", flush=True)
            del model
            torch.cuda.empty_cache()
    return np.mean([np.load(MODELS / r / "val_probs.npy") for r in runs], axis=0)


def temper(p: np.ndarray, t: float) -> np.ndarray:
    """softmax(log p / t): sınıf sırası (argmax) değişmez."""
    z = np.log(np.clip(p, 1e-9, 1)) / t
    z -= z.max(1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(1, keepdims=True)


def fit_t(p: np.ndarray, y: np.ndarray) -> float:
    """Doğrulama NLL'ini en aza indiren sıcaklık (log t üzerinde kaba ızgara + ince arama; tek parametre)."""
    def nll(t: float) -> float:
        return float(-np.log(temper(p, t)[np.arange(len(y)), y] + 1e-12).mean())

    grid = np.exp(np.linspace(np.log(0.3), np.log(3.0), 121))
    t0 = grid[int(np.argmin([nll(t) for t in grid]))]
    fine = t0 * np.exp(np.linspace(-0.02, 0.02, 41))
    return float(fine[int(np.argmin([nll(t) for t in fine]))])


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", nargs="+", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--calibrate", action="store_true")
    args = ap.parse_args()

    meta = xbd_meta()
    t, val_info = 1.0, {}
    if args.calibrate:
        pv = val_probs(args.runs)
        yv = meta.cls.to_numpy()[meta.split.to_numpy() == "val"] - 1
        t = fit_t(pv, yv)
        val_info = {"temperature": round(t, 4), "val_ece_raw": ece(pv, yv),
                    "val_ece_calibrated": ece(temper(pv, t), yv)}
        print("topluluk sıcaklığı", {k: round(v, 4) for k, v in val_info.items()}, flush=True)

    for region in REGIONS.values():
        gs = [gpd.read_file(region_file(region, r)).set_index("building_id").sort_index() for r in args.runs]
        P = np.stack([g[P_COLS].to_numpy() for g in gs])  # (model, bina, sınıf)
        g = gs[0].copy()
        m = temper(P.mean(0), t)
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

    # xBD test: olasılık ortalaması (+ sıcaklık)
    test = meta.split.to_numpy() == "test"
    y = meta.cls.to_numpy()[test] - 1
    pt = temper(np.mean([np.load(MODELS / r / "test_probs.npy") for r in args.runs], axis=0), t)
    res = {"runs": args.runs, **val_info, "test_ece": ece(pt, y), "test_building": summary(y, pt.argmax(1)),
           "test_pixel": summary(y, pt.argmax(1), weight=meta.area.to_numpy()[test])}
    out = MODELS / args.name
    out.mkdir(parents=True, exist_ok=True)
    (out / "metrics.json").write_text(json.dumps(res, indent=1))
    np.save(out / "test_probs.npy", pt)
    print("xBD test macro-F1", res["test_building"]["macro_f1"], "piksel harmonik F1",
          res["test_pixel"]["harmonic_f1"], "ECE", round(res["test_ece"], 4))


if __name__ == "__main__":
    main()
