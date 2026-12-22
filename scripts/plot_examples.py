"""EMS ile karşılaştırmadan iyi/kötü örnek görseller (öncesi | sonrası, bina sınırı camgöbeği).

Etiketin binaya net ait olması için yalnızca içinde tek bina bulunan EMS poligonları kullanılır.
Gruplar: doğru yıkılmış, kaçırılan yıkılmış, yanlış alarm, doğru hasarsız. Üstte öncesi, altta sonrası.
Çıktı: reports/figures/examples_<bölge>_<kaynak>.png
Kullanım: uv run python -I scripts/plot_examples.py --region Islahiye [--footprints microsoft]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_erosion

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from eval_ems import EMS_ORDER
from footprint_coverage import REGIONS, ems_buildings

from saat72.regions import area

N_PER = 8
TILE = 96 * 2
PAD, HEAD = 6, 22


def tile(c: np.ndarray, k: int) -> Image.Image:
    img = c[3 * k : 3 * k + 3].transpose(1, 2, 0).copy()
    m = c[6] > 0
    img[m & ~binary_erosion(m)] = (0, 255, 255)  # bina sınırı
    return Image.fromarray(img).resize((TILE, TILE), Image.NEAREST)


def single_building_matches(region: str, source: str) -> gpd.GeoDataFrame:
    aoi = {v: k for k, v in REGIONS.items()}[region]
    crs = area(region).crs
    pred = gpd.read_file(ROOT / f"data/processed/damage/{region}_{source}.geojson").to_crs(crs)
    ems = ems_buildings(aoi)
    ems = ems[ems.damage_gra.isin(EMS_ORDER)].to_crs(crs).reset_index(drop=True)
    ems["ems"] = ems.damage_gra.map(EMS_ORDER.index)
    if (ems.geom_type == "Point").all():  # nokta etiket (Kahramanmaraş): nokta 3 m tamponlu ayak izinde
        k = gpd.sjoin(ems[["ems", "geometry"]], pred.assign(geometry=pred.buffer(3.0)), predicate="within")
        k = k.drop_duplicates("building_id")
        return pred.merge(k[["building_id", "ems"]], on="building_id")
    j = gpd.sjoin(pred.assign(geometry=pred.centroid), ems[["ems", "geometry"]], predicate="within")
    n = j.groupby("index_right").size()
    return j[j.index_right.isin(n[n == 1].index)]


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--footprints", default="microsoft")
    ap.add_argument("--region", default="Islahiye")
    args = ap.parse_args()
    d = ROOT / "data/processed/damage"
    X = np.load(d / f"{args.region}_{args.footprints}_crops.npy", mmap_mode="r")
    pos = {int(b): i for i, b in enumerate(np.load(d / f"{args.region}_{args.footprints}_crop_ids.npy"))}
    m = single_building_matches(args.region, args.footprints)
    m = m[m.building_id.isin(pos)]
    groups = {
        "Correct: EMS Destroyed -> destroyed": m[(m.ems == 3) & (m.pred == "destroyed")],
        "Missed: EMS Destroyed -> no-damage": m[(m.ems == 3) & (m.pred == "no-damage")],
        "False alarm: EMS no damage -> major/destroyed": m[(m.ems == 0) & m.pred.isin(["major-damage", "destroyed"])],
        "Correct: EMS no damage -> no-damage": m[(m.ems == 0) & (m.pred == "no-damage")],
    }
    W = N_PER * (TILE + PAD) + PAD
    H = len(groups) * (HEAD + 2 * TILE + PAD + 14)
    canvas = Image.new("RGB", (W, H), (20, 20, 24))
    dr = ImageDraw.Draw(canvas)
    y = 0
    for title, g in groups.items():
        dr.text((PAD, y + 5), f"{args.region} | {title} (n={len(g)}) | top: pre, bottom: post", fill=(230, 230, 230))
        y += HEAD
        g = g.sample(min(N_PER, len(g)), random_state=72) if len(g) else g
        for j in range(len(g)):
            r = g.iloc[j]
            c = np.asarray(X[pos[int(r.building_id)]])
            x = PAD + j * (TILE + PAD)
            canvas.paste(tile(c, 0), (x, y))
            canvas.paste(tile(c, 1), (x, y + TILE))
            dr.text((x, y + 2 * TILE + 1), f"p(dmg)={r.p_major + r.p_destroyed:.2f}", fill=(200, 200, 200))
        y += 2 * TILE + PAD + 14
    out = ROOT / f"reports/figures/examples_{args.region}_{args.footprints}.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out)
    print(out)


if __name__ == "__main__":
    main()
