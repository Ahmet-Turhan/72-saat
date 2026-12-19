"""Kaydedilmiş Türkiye kesitlerini başka bir modelle yeniden sınıflandırır (görüntü okuma/hizalama tekrarlanmaz).

Girdi: data/processed/damage/<bölge>_<kaynak>.geojson + _crops.npy + _crop_ids.npy (infer_turkey.py)
Çıktı: data/processed/damage/<bölge>_<kaynak>_<run>.geojson (olasılık sütunları yeni modelden)
Kullanım: uv run python -I scripts/repredict_turkey.py --run resnet34_aug [--footprints microsoft]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import torch
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from footprint_coverage import REGIONS
from infer_turkey import CLASSES

from saat72.damage.model import SiameseDamageNet


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--footprints", default="microsoft")
    args = ap.parse_args()
    mdir = ROOT / "models/damage" / args.run
    ck = torch.load(mdir / "best.pt")
    model = SiameseDamageNet(ck["backbone"], pretrained=False).cuda().eval()
    model.load_state_dict(ck["model"])
    T = json.loads((mdir / "temperature.json").read_text())["temperature"]
    d = ROOT / "data/processed/damage"
    for region in REGIONS.values():
        base = d / f"{region}_{args.footprints}.geojson"
        if not base.exists():
            continue
        X = np.load(d / f"{region}_{args.footprints}_crops.npy", mmap_mode="r")
        ids = np.load(d / f"{region}_{args.footprints}_crop_ids.npy")
        probs = []
        with torch.no_grad():
            for i in range(0, len(X), 512):
                xb = torch.from_numpy(np.ascontiguousarray(X[i : i + 512])).cuda().float() / 255
                with torch.autocast("cuda", dtype=torch.bfloat16):
                    probs.append(F.softmax(model(xb).float() / T, 1).cpu())
        P = torch.cat(probs).numpy()
        g = gpd.read_file(base).set_index("building_id").loc[ids].reset_index()
        for k, name in enumerate(CLASSES):
            g["p_" + name.split("-")[0]] = P[:, k].round(4)
        g["pred"] = [CLASSES[k] for k in P.argmax(1)]
        g["confidence"] = P.max(1).round(4)
        g["entropy"] = (-(P * np.log(P + 1e-9)).sum(1) / np.log(4)).round(4)
        out = d / f"{region}_{args.footprints}_{args.run}.geojson"
        g.to_file(out, driver="GeoJSON")
        print(f"{region}: {len(g)} bina → {out.name}; dağılım: {g.pred.value_counts().to_dict()}", flush=True)


if __name__ == "__main__":
    main()
