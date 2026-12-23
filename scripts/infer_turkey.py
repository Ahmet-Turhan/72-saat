"""Türkiye çalışma bölgelerinde bina bazında hasar çıkarımı.

Akış: bölge alanı (EMS AOI ∩ öncesi ∩ sonrası kapsama) → ayak izleri → 200 m bloklar →
blok başına öncesi/sonrası 0.5 m ortak ızgara → hizalama (öncesi → sonrası, D-008) → bina kesitleri →
model + sıcaklık kalibrasyonu → GeoJSON (sınıf olasılıkları, güven, hizalama bilgisi).
Referans görüntü sonrasıdır (EMS etiketleri sonrası görüntüde çizilmiştir).

Kullanım: uv run python -I scripts/infer_turkey.py --footprints microsoft [--run resnet34] [--regions Islahiye]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import geopandas as gpd
import joblib
import numpy as np
import pandas as pd
import rasterio
import torch
import torch.nn.functional as F
from rasterio.features import rasterize
from rasterio.merge import merge
from rasterio.transform import from_origin
from scipy.ndimage import find_objects

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from footprint_coverage import ms_buildings, osm_buildings

from saat72.damage.baseline import features
from saat72.damage.coreg import apply_shift, estimate_shift
from saat72.damage.crops import make_crop_from_labels
from saat72.damage.model import SiameseDamageNet
from saat72.regions import Area, areas

RAW = ROOT / "data/raw"
RES = 0.5  # ortak ızgara çözünürlüğü (m)
BLOCK = 200.0  # blok kenarı (m)
MARGIN = 60.0  # blok çevresi bağlam payı (m)
CLASSES = ["no-damage", "minor-damage", "major-damage", "destroyed"]


def region_area(area: Area, sel: pd.DataFrame) -> gpd.GeoSeries:
    """Bölge sınırı ∩ öncesi kapsamı ∩ sonrası kapsamı (bölgenin metrik CRS'inde)."""
    inv = gpd.read_file(RAW / "maxar/inventory.geojson")
    geom = area.polygon(4326)
    for phase in ("pre", "post"):
        s = sel[(sel.region == area.imagery) & (sel.phase == phase)]
        cov = inv[inv.visual_href.isin(s.href)].union_all()
        geom = geom.intersection(cov)
    return gpd.GeoSeries([geom], crs=4326).to_crs(area.crs)


def tile_paths(region: str, phase: str) -> list[Path]:
    return sorted((RAW / "maxar" / region / phase).glob("*.tif"))


def read_block(paths: list[Path], bounds: tuple) -> np.ndarray:
    """Blok sınırlarını ortak 0.5 m ızgarada okur → (H,W,3) uint8 (boş: 0)."""
    arr, _ = merge([str(p) for p in paths], bounds=bounds, res=RES, nodata=0, indexes=[1, 2, 3],
                   resampling=rasterio.enums.Resampling.bilinear)
    return arr.transpose(1, 2, 0)


def load_footprints(source: str, area: gpd.GeoSeries) -> gpd.GeoDataFrame:
    b = tuple(area.to_crs(4326).total_bounds)
    if source == "microsoft":
        import io

        import requests
        from footprint_coverage import MS_INDEX

        cached = RAW / "msbuildings/dataset-links.csv"  # dizin yerelde varsa (kesik bağlantıda) onu kullan
        index = pd.read_csv(cached) if cached.exists() else pd.read_csv(io.StringIO(requests.get(MS_INDEX, timeout=300).text))
        fp = ms_buildings(b, index)
    else:
        fp = osm_buildings()[["geometry"]]
    fp = fp.to_crs(area.crs)
    fp = fp[fp.geometry.centroid.within(area.iloc[0])].reset_index(drop=True)
    fp["building_id"] = np.arange(len(fp))
    return fp


def block_crops(fp: gpd.GeoDataFrame, pre_p: list[Path], post_p: list[Path], name: str) -> tuple[list, list]:
    """Ayak izlerini 200 m bloklarda kesitler: blok kayması (öncesi → sonrası) ölçülür, hizalanır, kesilir."""
    fp = fp.copy()
    c = fp.geometry.centroid
    fp["block"] = list(zip((c.x // BLOCK).astype(int), (c.y // BLOCK).astype(int), strict=True))
    blocks = sorted(fp.block.unique())
    print(f"{name}: {len(fp)} bina, {len(blocks)} blok", flush=True)

    def bounds_of(bk):
        x0, y0 = bk[0] * BLOCK - MARGIN, bk[1] * BLOCK - MARGIN
        return (x0, y0, x0 + BLOCK + 2 * MARGIN, y0 + BLOCK + 2 * MARGIN)

    # 1. geçiş: blok kaymaları
    shifts = {}
    for bk in blocks:
        pre, post = read_block(pre_p, bounds_of(bk)), read_block(post_p, bounds_of(bk))
        valid = min((pre.max(-1) > 0).mean(), (post.max(-1) > 0).mean())
        if valid < 0.9:
            shifts[bk] = (np.zeros(2), np.nan, np.nan, False)
            continue
        shifts[bk] = estimate_shift(pre, post)
    good = np.array([s[0] for s in shifts.values() if s[3]])
    med = np.median(good, 0) if len(good) else np.zeros(2)
    print(f"  güvenilir blok {len(good)}/{len(blocks)}, medyan kayma {np.hypot(*med) * RES:.1f} m", flush=True)

    # 2. geçiş: hizala, kesitle
    rows, crops = [], []
    for bk in blocks:
        b = bounds_of(bk)
        pre, post = read_block(pre_p, b), read_block(post_p, b)
        s, _, after, ok = shifts[bk]
        pre = apply_shift(pre, s if ok else med)
        tr = from_origin(b[0], b[3], RES, RES)
        sub = fp[fp.block == bk]
        ids = rasterize(zip(sub.geometry, sub.building_id + 1, strict=True), out_shape=pre.shape[:2],
                        transform=tr, fill=0, dtype="int32")
        objs = find_objects(ids)  # her binanın raster sınırları (tek geçiş)
        sizes = np.bincount(ids.ravel(), minlength=len(objs) + 1)
        for bid in sub.building_id:
            sl = objs[bid] if bid < len(objs) else None
            if sl is None or sizes[bid + 1] < 8:  # 0.5 m'de 2 m²'den küçük: atla
                continue
            bbox = (sl[0].start, sl[1].start, sl[0].stop, sl[1].stop)
            crop = make_crop_from_labels(pre, post, ids, bid + 1, bbox)
            vis = (crop[0:3].max(0) > 0).mean(), (crop[3:6].max(0) > 0).mean()
            crops.append(crop)
            rows.append({"building_id": int(bid), "shift_m": round(float(np.hypot(*(s if ok else med))) * RES, 2),
                         "shift_reliable": ok, "ncc_after": None if np.isnan(after) else round(float(after), 3),
                         "valid_pre": round(float(vis[0]), 3), "valid_post": round(float(vis[1]), 3),
                         "extent_px": int(max(bbox[2] - bbox[0], bbox[3] - bbox[1]))})  # 0,5 m piksel
    return crops, rows


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--footprints", choices=["microsoft", "osm"], required=True)
    ap.add_argument("--run", default="resnet34")
    ap.add_argument("--regions", nargs="+", default=[n for n, a in areas().items() if a.imagery])
    args = ap.parse_args()
    mdir = ROOT / "models/damage" / args.run
    ck = torch.load(mdir / "best.pt")
    model = SiameseDamageNet(ck["backbone"], pretrained=False).cuda().eval()
    model.load_state_dict(ck["model"])
    T = json.loads((mdir / "temperature.json").read_text())["temperature"]
    bpath = ROOT / "models/damage/baseline/model.joblib"
    baseline = joblib.load(bpath) if bpath.exists() else None
    sel = pd.read_csv(RAW / "maxar/selection.csv", dtype={"quadkey": str})
    out_dir = ROOT / "data/processed/damage"
    out_dir.mkdir(parents=True, exist_ok=True)

    for region, ar in areas().items():
        if region not in args.regions or not ar.imagery:
            continue
        area = region_area(ar, sel)
        fp = load_footprints(args.footprints, area)
        pre_p, post_p = tile_paths(ar.imagery, "pre"), tile_paths(ar.imagery, "post")
        crops, rows = block_crops(fp, pre_p, post_p, region)
        X = torch.from_numpy(np.stack(crops))
        # Örnek görseller için kesitler ve sırasıyla bina kimlikleri
        np.save(out_dir / f"{region}_{args.footprints}_crops.npy", X.numpy())
        np.save(out_dir / f"{region}_{args.footprints}_crop_ids.npy", np.array([r["building_id"] for r in rows]))
        probs = []
        with torch.no_grad():
            for i in range(0, len(X), 512):
                xb = X[i : i + 512].cuda().float() / 255
                with torch.autocast("cuda", dtype=torch.bfloat16):
                    probs.append(F.softmax(model(xb).float() / T, 1).cpu())
        P = torch.cat(probs).numpy()
        res = pd.DataFrame(rows)
        for k, name in enumerate(CLASSES):
            res["p_" + name.split("-")[0]] = P[:, k].round(4)
        res["pred"] = [CLASSES[k] for k in P.argmax(1)]
        res["confidence"] = P.max(1).round(4)
        res["entropy"] = (-(P * np.log(P + 1e-9)).sum(1) / np.log(4)).round(4)  # 0..1
        # Referans yöntem (baseline) aynı kesitlerle: Türkiye karşılaştırması için
        if baseline is not None:
            Xn = X.numpy()
            Fb = np.concatenate([features(Xn[i : i + 4096]) for i in range(0, len(Xn), 4096)])
            Pb = baseline.predict_proba(Fb)
            res["b_pred"] = [CLASSES[k] for k in Pb.argmax(1)]
            res["b_p_damaged"] = (Pb[:, 2] + Pb[:, 3]).round(4)
        g = fp.merge(res, on="building_id").to_crs(4326)
        path = out_dir / f"{region}_{args.footprints}.geojson"
        g.to_file(path, driver="GeoJSON")
        print(f"  {len(g)} bina → {path.relative_to(ROOT)}; dağılım: {g.pred.value_counts().to_dict()}", flush=True)


if __name__ == "__main__":
    main()
