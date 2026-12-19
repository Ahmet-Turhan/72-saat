"""xBD parquet dosyalarından bina kesitleri üretir.

Çıktı (data/processed/xbd/): her parquet parçası için <parça>.npy (N,7,96,96) uint8 + meta parquet.
Meta: image_name, disaster, split (train/val/test), cls (1..4), bbox, area.
Doğrulama seti: train görüntülerinin ~%10'u, görüntü adının sabit özetine göre (her afetten orantılı).
Kullanım: uv run python -I scripts/build_xbd_crops.py [--workers 6]
"""

from __future__ import annotations

import argparse
import io
import sys
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.parquet as pq
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from saat72.damage.crops import instances_from_damage_mask, make_crop

SRC = ROOT / "data/raw/xbd/data"
OUT = ROOT / "data/processed/xbd"
VAL_MOD = 10  # görüntülerin 1/10'u doğrulama


def decode(cell: dict) -> np.ndarray:
    return np.array(Image.open(io.BytesIO(cell["bytes"])))


def process(path: Path) -> str:
    out = OUT / (path.stem + ".npy")
    if out.exists():
        return f"var: {path.name}"
    base_split = path.name.split("-")[0]
    pf = pq.ParquetFile(path)
    xs, meta = [], []
    for rg in range(pf.num_row_groups):
        for r in pf.read_row_group(rg).to_pylist():
            name = r["image_name"].split("/")[-1]
            pre, post, dmg = decode(r["t1_image"]), decode(r["t2_image"]), decode(r["t2_mask"])
            split = base_split
            if split == "train" and zlib.crc32(name.encode()) % VAL_MOD == 0:
                split = "val"
            for inst, mask in instances_from_damage_mask(dmg):
                xs.append(make_crop(pre, post, mask, inst.bbox))
                meta.append({"image_name": name, "disaster": name.rsplit("_", 1)[0], "split": split,
                             "cls": inst.cls, "bbox": list(inst.bbox), "area": inst.area})
    np.save(out, np.stack(xs))  # .npy: eğitimde mmap ile okunur
    pd.DataFrame(meta).to_parquet(out.with_suffix(".parquet"))
    return f"{path.name}: {len(xs)} bina"


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    files = sorted(SRC.glob("train-*.parquet")) + sorted(SRC.glob("test-*.parquet"))
    with ProcessPoolExecutor(args.workers) as ex:
        for msg in ex.map(process, files):
            print(msg, flush=True)
    meta = pd.concat([pd.read_parquet(p) for p in sorted(OUT.glob("*.parquet"))])
    print(meta.groupby(["split", "cls"]).size().unstack())


if __name__ == "__main__":
    main()
