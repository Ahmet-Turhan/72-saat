"""Sentetik hasar örnekleri: gerçek yıkıntı dokusu, sağlam binaların sonrası görüntüsüne yapıştırılır.

Kaynaklar yalnız değerlendirme bölgeleri dışındaki EMSR648 AOI'leridir (configs/synthetic.toml).
Alt komutlar (sırayla):
  download  seçili Maxar karelerini indirir → data/raw/maxar/synth/<quadkey>/{pre,post}_<katalog>.tif
  intact    EMS'nin "No visible damage" dediği Microsoft binalarından öncesi/sonrası kesitler
  rubble    EMS "Destroyed" poligonlarının sonrası görüntüsünden yıkıntı yamaları
  synth     sağlam kesitlerin bir kısmına yıkıntı yapıştırır, örnek görsel üretir
Çıktı: data/processed/synthetic/turkey.npy (N,7,96,96) + turkey.parquet (kind: intact | synthetic, cls)
Kullanım: uv run python -I scripts/build_synthetic.py download intact rubble synth
"""

from __future__ import annotations

import argparse
import sys
import tomllib
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy.ndimage import binary_dilation, gaussian_filter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from footprint_coverage import REGIONS, ems_buildings
from infer_turkey import RES, block_crops, load_footprints, read_block

from saat72.damage.crops import CONTEXT, CROP_SIZE, MIN_SIDE
from saat72.regions import utm_crs

RAW = ROOT / "data/raw/maxar"
TILES = RAW / "synth"
OUT = ROOT / "data/processed/synthetic"
QUAKE = pd.Timestamp("2023-02-06T01:17:00Z")
CFG = tomllib.loads((ROOT / "configs/synthetic.toml").read_text(encoding="utf-8"))


def tile_items() -> pd.DataFrame:
    """Her quadkey için en son öncesi ve en erken sonrası çekim (maxar_select ile aynı kural)."""
    qks = {q: CFG["intact"]["aoi"] for q in CFG["intact"]["quadkeys"]}
    qks |= {q: aoi for aoi, qs in CFG["rubble"]["quadkeys"].items() for q in qs}
    if set(qks.values()) & set(REGIONS):
        sys.exit("değerlendirme AOI'si sentetik kaynakta kullanılamaz")
    mx = gpd.read_file(RAW / "inventory.geojson")
    mx["t"] = pd.to_datetime(mx["datetime"], utc=True)
    rows = []
    for qk, aoi in qks.items():
        g = mx[mx.quadkey == qk]
        pre, post = g[g.t < QUAKE].sort_values("t"), g[g.t >= QUAKE].sort_values("t")
        for phase, r in (("pre", pre.iloc[-1]), ("post", post.iloc[0])):
            rows.append({"quadkey": qk, "aoi": aoi, "phase": phase, "catalog_id": r.catalog_id, "href": r.visual_href,
                         "off_nadir": r.off_nadir, "path": TILES / qk / f"{phase}_{r.catalog_id}.tif",
                         "geometry": r.geometry})
    return gpd.GeoDataFrame(rows, crs=mx.crs)


def download(items: pd.DataFrame) -> None:
    for i, r in enumerate(items.itertuples(), 1):
        if r.path.exists():
            continue
        r.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = r.path.with_suffix(".part")
        with requests.get(r.href, stream=True, timeout=60) as resp:
            resp.raise_for_status()
            with tmp.open("wb") as fh:
                for chunk in resp.iter_content(1 << 22):
                    fh.write(chunk)
        tmp.replace(r.path)
        print(f"[{i}/{len(items)}] {r.path.relative_to(RAW)} {r.path.stat().st_size / 1e6:.0f} MB", flush=True)


def coverage(items: pd.DataFrame, qk: str):
    """Kare için öncesi ∩ sonrası kapsamı (EPSG:4326)."""
    g = items[items.quadkey == qk]
    return g.geometry.iloc[0].intersection(g.geometry.iloc[1])


def paths(items: pd.DataFrame, qk: str, phase: str) -> list[Path]:
    return [items[(items.quadkey == qk) & (items.phase == phase)].path.iloc[0]]


def intact(items: pd.DataFrame) -> None:
    """Sağlam binalar: EMS'nin hasar görmedi dediği ayak izleri (gerçek, bina düzeyinde etiket)."""
    aoi = CFG["intact"]["aoi"]
    ems = ems_buildings(aoi)
    xs, metas = [], []
    for qk in CFG["intact"]["quadkeys"]:
        cov = coverage(items, qk)
        crs = utm_crs(cov.centroid.x, cov.centroid.y)
        area = gpd.GeoSeries([cov], crs=4326).to_crs(crs)
        fp = load_footprints("microsoft", area)
        # EMS burada bina başına nokta verir: 3 m tamponda yalnız "hasar görülmedi" noktası olan binalar
        pts = ems[ems.intersects(cov)].to_crs(crs)
        hit = gpd.sjoin(fp[["geometry"]].assign(geometry=fp.buffer(3.0)), pts, predicate="intersects")
        clean = hit.groupby(level=0).damage_gra.agg(lambda d: (d == "No visible damage").all())
        fp = fp.loc[clean.index[clean.to_numpy()]].reset_index(drop=True)
        fp["building_id"] = np.arange(len(fp))
        crops, rows = block_crops(fp, paths(items, qk, "pre"), paths(items, qk, "post"), f"{aoi} {qk}")
        m = pd.DataFrame(rows)
        keep = ((m.valid_pre > 0.9) & (m.valid_post > 0.9)).to_numpy()  # görüntü dışına taşan kesitler atılır
        xs.append(np.stack(crops)[keep])
        metas.append(m[keep].assign(aoi=aoi, quadkey=qk))
        print(f"  {keep.sum()} kesit", flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    np.save(OUT / "intact.npy", np.concatenate(xs))
    pd.concat(metas, ignore_index=True).to_parquet(OUT / "intact.parquet")


def rubble(items: pd.DataFrame) -> None:
    """Yıkıntı yamaları: EMS "Destroyed" poligonunun sonrası görüntüsü (0,5 m) ve poligon maskesi."""
    patches, meta = {}, []
    for aoi, qks in CFG["rubble"]["quadkeys"].items():
        ems = ems_buildings(aoi)
        dst = ems[ems.damage_gra == "Destroyed"]
        for qk in qks:
            cov = coverage(items, qk)
            crs = utm_crs(cov.centroid.x, cov.centroid.y)
            sub = dst[dst.within(cov)].to_crs(crs)
            for geom in sub.geometry:
                if geom.geom_type not in ("Polygon", "MultiPolygon"):
                    continue
                x0, y0, x1, y1 = geom.bounds
                b = (x0 - 2, y0 - 2, x1 + 2, y1 + 2)
                img = read_block(paths(items, qk, "post"), b)
                m = rasterize([(geom, 1)], out_shape=img.shape[:2], transform=from_origin(b[0], b[3], RES, RES),
                              fill=0, dtype="uint8").astype(bool)
                if m.sum() < 400 or (img[m].max(-1) == 0).mean() > 0.02:  # < 100 m² ya da görüntü dışı
                    continue
                k = len(meta)
                patches[f"img{k}"], patches[f"mask{k}"] = img, m
                meta.append({"aoi": aoi, "quadkey": qk, "area_m2": round(float(geom.area)), "px": int(m.sum())})
    OUT.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(OUT / "rubble.npz", **patches)
    pd.DataFrame(meta).to_parquet(OUT / "rubble.parquet")
    print(pd.DataFrame(meta).groupby("aoi").agg(n=("px", "size"), median_m2=("area_m2", "median")), flush=True)


def paste(crop: np.ndarray, extent_px: int, img: np.ndarray, pmask: np.ndarray, rng: np.random.Generator,
          cfg: dict) -> np.ndarray | None:
    """Kesitin sonrası kanallarına (3:6) bina çevresinde yıkıntı dokusu yapıştırır. Uymazsa None."""
    side = max(round(extent_px * CONTEXT), MIN_SIDE)
    k = CROP_SIZE / side  # kesit pikseli / kaynak pikseli (ikisi de 0,5 m ızgaradan)
    m = crop[6] > 0
    if not m.any():
        return None
    grow = max(1, round(cfg["dilate"] * extent_px * k))
    target = binary_dilation(m, iterations=grow)
    tr, tc = np.nonzero(target)
    r0, r1, c0, c1 = tr.min(), tr.max() + 1, tc.min(), tc.max() + 1
    h, w = round((r1 - r0) / k), round((c1 - c0) / k)  # gereken yama boyutu (kaynak pikseli)
    H, W = pmask.shape
    f = max(h / H, w / W)
    if f > 2.5:  # yama çok küçük: aşırı büyütme dokuyu bozar
        return None
    if f > 1:  # büyük binalar için yama büyütülür (yoksa sentetik örnekler küçük binalara yığılır)
        H, W = int(np.ceil(H * f)), int(np.ceil(W * f))
        img = np.asarray(Image.fromarray(img).resize((W, H), Image.BILINEAR))
        pmask = np.asarray(Image.fromarray(pmask.astype(np.uint8)).resize((W, H), Image.NEAREST)).astype(bool)
    for _ in range(20):  # poligonun içinde kalan bir pencere ara
        y, x = rng.integers(0, H - h + 1), rng.integers(0, W - w + 1)
        if pmask[y:y + h, x:x + w].mean() >= 0.85:
            break
    else:
        return None
    win = Image.fromarray(img[y:y + h, x:x + w]).resize((c1 - c0, r1 - r0), Image.BILINEAR)
    rub = np.asarray(win).astype(np.float32).transpose(2, 0, 1)
    post = crop[3:6].astype(np.float32)
    bg = post[:, ~target]
    a = cfg["colour_match"]
    for ch in range(3):  # renk: yamanın kendi rengi ile hedef sahnenin arasında
        mr, sr = rub[ch].mean(), rub[ch].std() + 1e-3
        mt, st = bg[ch].mean(), bg[ch].std() + 1e-3
        rub[ch] = (rub[ch] - mr) / sr * (sr * (1 - a) + st * a) + (mr * (1 - a) + mt * a)
    alpha = gaussian_filter(target.astype(np.float32), cfg["feather_px"])[r0:r1, c0:c1]
    alpha = np.where(target[r0:r1, c0:c1], np.maximum(alpha, 0.5), alpha)
    seg = post[:, r0:r1, c0:c1]
    post[:, r0:r1, c0:c1] = seg * (1 - alpha) + rub * alpha
    out = crop.copy()
    out[3:6] = np.clip(post, 0, 255).astype(np.uint8)
    return out


def synth() -> None:
    cfg = CFG["synthesis"]
    rng = np.random.default_rng(cfg["seed"])
    X = np.load(OUT / "intact.npy")
    meta = pd.read_parquet(OUT / "intact.parquet")
    rz = np.load(OUT / "rubble.npz")
    n_r = len(pd.read_parquet(OUT / "rubble.parquet"))
    rub = [(rz[f"img{k}"], rz[f"mask{k}"]) for k in range(n_r)]
    pick = rng.random(len(X)) < cfg["paste_share"]
    out_x, rows = [], []
    for i in np.flatnonzero(~pick):  # sağlam kalanlar: gerçek "hasarsız" örnek
        out_x.append(X[i])
        rows.append(meta.iloc[i].to_dict() | {"kind": "intact", "cls": 1, "rubble": -1})
    failed = 0
    side = np.array([min(m.shape) for _, m in rub])  # yamanın kısa kenarı (kaynak pikseli)
    for i in np.flatnonzero(pick):
        need = meta.extent_px.iloc[i] * (1 + 2 * cfg["dilate"])
        cand = np.flatnonzero(side * 2.5 >= need)  # büyük binaya yetecek kadar büyük yamalar
        y = None
        for _ in range(10 if cand.size else 0):
            r = int(rng.choice(cand))
            y = paste(X[i], int(meta.extent_px.iloc[i]), *rub[r], rng, cfg)
            if y is not None:
                break
        if y is None:
            failed += 1
            continue
        out_x.append(y)
        rows.append(meta.iloc[i].to_dict() | {"kind": "synthetic", "cls": 4, "rubble": r})
    np.save(OUT / "turkey.npy", np.stack(out_x))
    df = pd.DataFrame(rows)
    df.to_parquet(OUT / "turkey.parquet")
    print(df.kind.value_counts().to_dict(), f"yapıştırılamayan {failed} (yama binadan küçük)", flush=True)
    figure(X, meta, np.stack(out_x), df)


def figure(X, meta, Y, df, n: int = 6) -> None:
    """Örnek ızgara (PIL): satırlar öncesi | gerçek sonrası | sentetik sonrası, ayak izi sarı çizgiyle."""
    from PIL import ImageDraw, ImageFont

    syn = df.index[df.kind == "synthetic"].to_numpy()
    pick = np.random.default_rng(1).choice(syn, n, replace=False)
    key = meta.set_index(["quadkey", "building_id"]).index
    z, pad, top = 2 * CROP_SIZE, 6, 22
    sheet = Image.new("RGB", (n * (z + pad) + pad, 3 * (z + pad + top)), (24, 24, 27))
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=14)  # Türkçe karakterli gömülü yazı tipi
    for row, title in enumerate(("öncesi", "gerçek sonrası", "sentetik sonrası")):
        draw.text((pad, row * (z + pad + top) + 3), title, fill=(220, 220, 220), font=font)
    for j, k in enumerate(pick):
        src = X[key.get_loc((df.quadkey.iloc[k], df.building_id.iloc[k]))]
        edge = binary_dilation(src[6] > 0) & ~(src[6] > 0)
        for row, im in enumerate((src[0:3], src[3:6], Y[k][3:6])):
            a = im.transpose(1, 2, 0).copy()
            a[edge] = (242, 193, 78)
            tile = Image.fromarray(a).resize((z, z), Image.NEAREST)
            sheet.paste(tile, (pad + j * (z + pad), row * (z + pad + top) + top))
    out = ROOT / "reports/figures/synthetic_examples.png"
    sheet.save(out)
    print(out.relative_to(ROOT), flush=True)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("steps", nargs="+", choices=["download", "intact", "rubble", "synth"])
    args = ap.parse_args()
    items = tile_items()
    if "download" in args.steps:
        print(f"{len(items)} dosya", flush=True)
        download(items)
    if "intact" in args.steps:
        intact(items)
    if "rubble" in args.steps:
        rubble(items)
    if "synth" in args.steps:
        synth()


if __name__ == "__main__":
    main()
