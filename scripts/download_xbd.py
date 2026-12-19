"""xBD (xView2) train + test parquet dosyalarını Hugging Face aynasından indirir ve SHA-256 ile doğrular.

Kullanım: uv run python -I scripts/download_xbd.py [--splits train test]
"""

import argparse
import hashlib
import sys
from pathlib import Path

import requests
from huggingface_hub import hf_hub_download

REPO = "kshitijrajsharma/xview2-xbd"
OUT = Path(__file__).resolve().parents[1] / "data" / "raw" / "xbd"
# Resmi xBD sürümündeki görüntü çifti sayıları
OFFICIAL_COUNTS = {"train": 2799, "test": 933}


def list_files(splits: list[str]) -> list[dict]:
    url = f"https://huggingface.co/api/datasets/{REPO}/tree/main/data"
    files = requests.get(url, timeout=60).json()
    return [f for f in files if f["path"].split("/")[-1].split("-")[0] in splits]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 22), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--splits", nargs="+", default=["train", "test"])
    args = ap.parse_args()

    files = list_files(args.splits)
    total = sum(f["size"] for f in files)
    print(f"{len(files)} dosya, {total / 1e9:.2f} GB")
    for i, f in enumerate(files, 1):
        local = OUT / f["path"]
        expected = f["lfs"]["oid"]
        # Zaten doğrulanmış dosyayı atla
        if local.exists() and local.stat().st_size == f["size"] and sha256(local) == expected:
            print(f"[{i}/{len(files)}] var: {f['path']}")
            continue
        hf_hub_download(REPO, f["path"], repo_type="dataset", local_dir=OUT)
        ok = sha256(local) == expected
        print(f"[{i}/{len(files)}] {f['path']} sha256 {'OK' if ok else 'HATALI'}", flush=True)
        if not ok:
            sys.exit(f"Checksum uyuşmuyor: {f['path']}")

    # Satır sayılarını resmi sayılarla karşılaştır
    import pyarrow.parquet as pq

    for split in args.splits:
        n = sum(pq.ParquetFile(p).metadata.num_rows for p in sorted((OUT / "data").glob(f"{split}-*.parquet")))
        ref = OFFICIAL_COUNTS.get(split)
        print(f"{split}: {n} çift (resmi: {ref}) {'OK' if n == ref else 'FARKLI'}")


if __name__ == "__main__":
    main()
