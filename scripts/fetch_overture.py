"""Overture Maps "places": Muğla'daki işletme ve kurum adları → data/raw/overture/mugla_places.parquet

Dünya dosyalarının yalnız başlıkları ve Muğla'yı örten satır grupları okunur. Yalnız ad, tür, adres, güven ve konum alınır;
telefon, e-posta ve sosyal medya alanları indirilmez. Lisans: CDLA-Permissive-2.0 (bazı kayıtlar Apache-2.0).
Kullanım: python -I scripts/fetch_overture.py [--release 2026-12-16.0]
"""

from __future__ import annotations

import argparse
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import pandas as pd
import pyarrow.fs as pafs
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data/raw/overture/mugla_places.parquet"
BBOX = (27.15, 36.25, 29.85, 37.65)
WANT = ["names", "categories", "basic_category", "taxonomy", "confidence", "addresses", "operating_status", "bbox"]


def retry(fn, tries: int = 6):
    """Bağlantı koparsa bekleyip yeniden dener."""
    for i in range(tries):
        try:
            return fn()
        except OSError as e:
            if i == tries - 1:
                raise
            print("yeniden deneniyor:", str(e)[:90], flush=True)
            time.sleep(5 * (i + 1))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--release", default="2026-12-16.0")
    rel = ap.parse_args().release
    s3 = pafs.S3FileSystem(anonymous=True, region="us-west-2")
    files = [f.path for f in retry(lambda: s3.get_file_info(pafs.FileSelector(f"overturemaps-us-west-2/release/{rel}/theme=places/type=place"))) if f.size]

    def hits(path: str) -> tuple[str, list[int]]:
        m = retry(lambda: pq.ParquetFile(s3.open_input_file(path)).metadata)
        col = {m.schema.column(i).path: i for i in range(len(m.schema))}
        st = lambda g, k: m.row_group(g).column(col[f"bbox.{k}"]).statistics
        return path, [g for g in range(m.num_row_groups) if st(g, "xmin").min <= BBOX[2] and st(g, "xmax").max >= BBOX[0]
                      and st(g, "ymin").min <= BBOX[3] and st(g, "ymax").max >= BBOX[1]]
    with ThreadPoolExecutor(2) as ex:
        found = [(p, g) for p, g in ex.map(hits, files) if g]
    print("satır grubu", [(p.rsplit("/", 1)[1][:10], len(g)) for p, g in found], flush=True)
    parts = []
    for p, groups in found:
        f = retry(lambda p=p: pq.ParquetFile(s3.open_input_file(p)))
        cols = [c for c in WANT if c in f.schema_arrow.names]
        for g in groups:                                       # grup grup: kopan parça tek başına yinelenir
            parts.append(retry(lambda p=p, g=g, cols=cols: pq.ParquetFile(s3.open_input_file(p)).read_row_group(g, columns=cols).to_pandas()))
            print("grup", g, len(parts[-1]), flush=True)
    d = pd.concat(parts, ignore_index=True)
    x, y = d.bbox.map(lambda b: (b["xmin"] + b["xmax"]) / 2), d.bbox.map(lambda b: (b["ymin"] + b["ymax"]) / 2)
    keep = x.between(BBOX[0], BBOX[2]) & y.between(BBOX[1], BBOX[3])
    out = pd.DataFrame({"name": d.names.map(lambda n: (n or {}).get("primary")), "category": d.categories.map(lambda c: (c or {}).get("primary")) if "categories" in d else d.basic_category,
                        "confidence": d.confidence, "status": d.get("operating_status"),
                        "address": d.addresses.map(lambda a: a[0].get("freeform") if a is not None and len(a) else None)})
    g = gpd.GeoDataFrame(out, geometry=gpd.points_from_xy(x, y), crs=4326)[keep & out.name.notna()]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    g.to_parquet(OUT)
    print("kayıt", len(g), "| güven ≥ 0,6:", int((g.confidence >= .6).sum()), "| adresli", int(g.address.notna().sum()), "|", OUT.stat().st_size // 1024, "KB")
    print(g.category.value_counts().head(60).to_dict(), g.status.value_counts().to_dict())
    print(g.cx[28.85:29.45, 36.45:36.85].drop(columns="geometry").sample(15, random_state=1).to_string())


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
