"""Yanık alanı için referans yöntem: dNBR (Sentinel-2 öncesi/sonrası) ve EFFIS sınırlarıyla karşılaştırma.

NBR = (B8A - B12) / (B8A + B12), dNBR = NBR_öncesi - NBR_sonrası.
Şiddet sınıfları (Key & Benson 2006, USGS): <0.10 yanmamış, 0.10-0.27 düşük, 0.27-0.44 orta-düşük,
0.44-0.66 orta-yüksek, >=0.66 yüksek.

Karşılaştırma piksel düzeyinde (10 m). EFFIS sınırları MODIS (250 m) tabanlı olduğu için ayrıca sınırın
±250 m yakınındaki pikseller hariç tutularak da ölçülür. Eşik bölge dışında seçilir: her bölge için diğer
bölgelerde F1'i en yüksek yapan eşik (sızıntı yok).

Çıktı: data/processed/fire/<bölge>_dnbr.tif (dNBR x1000, int16), reports/fire_baseline.json
Kullanım: python -I scripts/fire_baseline.py
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from rasterio.features import rasterize

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from saat72.fire.metrics import KEY_BENSON, confusion_metrics, severity
from saat72.regions import Area, areas

S2 = ROOT / "data/raw/s2"
OUT = ROOT / "data/processed/fire"
REPORT = ROOT / "reports/fire_baseline.json"
BAD_SCL = [0, 1, 3, 6, 8, 9, 10, 11]  # boş, doygun, gölge, su, bulut, sirrus, kar
TOLERANCE_M = 250
THRESHOLDS = np.round(np.arange(0.05, 0.50, 0.01), 2)


def load(area_name: str) -> tuple[dict[str, np.ndarray], dict]:
    bands = {}
    for k in ("pre", "post"):
        with rasterio.open(S2 / area_name / f"{k}.tif") as src:
            names = list(src.descriptions)
            a = src.read()
            prof = src.profile
            bands[k] = {n: a[i] for i, n in enumerate(names)}
    return bands, prof


def nbr(b: dict[str, np.ndarray]) -> np.ndarray:
    nir, swir = b["B8A"].astype(np.float32), b["B12"].astype(np.float32)
    with np.errstate(invalid="ignore", divide="ignore"):
        return (nir - swir) / (nir + swir)


def reference(area: Area, prof: dict, pre_utc: str, post_utc: str) -> tuple[np.ndarray, np.ndarray]:
    """Öncesi-sonrası arasında başlayan tüm EFFIS yangınları (bölgedeki küçük yangınlar dahil)."""
    r = area.reference
    g = gpd.read_file(ROOT / f"data/raw/effis/effis_ba_{r['year']}.geojson").to_crs(prof["crs"])
    # EFFIS FIREDATE saat dilimi belirtilmiyor; UTC kabul edilir (D-022)
    start = pd.to_datetime(g["FIREDATE"], utc=True)
    g = g[(start > pd.Timestamp(pre_utc)) & (start <= pd.Timestamp(post_utc))]
    shape = (prof["height"], prof["width"])
    burnt = rasterize(g.geometry, shape, transform=prof["transform"], fill=0, default_value=1, dtype="uint8")
    edge = g.geometry.boundary.buffer(TOLERANCE_M)
    near = rasterize(edge, shape, transform=prof["transform"], fill=0, default_value=1, dtype="uint8")
    return burnt.astype(bool), near.astype(bool)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    data = {}
    for name, area in areas("wildfire").items():
        sel = json.loads((S2 / name / "selection.json").read_text(encoding="utf-8"))["selected"]
        b, prof = load(name)
        d = nbr(b["pre"]) - nbr(b["post"])
        valid = np.isfinite(d) & ~np.isin(b["pre"]["SCL"], BAD_SCL) & ~np.isin(b["post"]["SCL"], BAD_SCL)
        inside = rasterize([area.polygon(prof["crs"])], d.shape, transform=prof["transform"], fill=0,
                           default_value=1, dtype="uint8").astype(bool)
        valid &= inside
        ref, near = reference(area, prof, sel["pre"]["utc"], sel["post"]["utc"])
        out = prof | {"count": 1, "dtype": "int16", "nodata": -32768}
        with rasterio.open(OUT / f"{name}_dnbr.tif", "w", **out) as dst:
            dst.write(np.where(valid, np.clip(d * 1000, -2000, 2000), -32768).astype(np.int16), 1)
        data[name] = {"d": d[valid], "ref": ref[valid], "far": ~near[valid], "sel": sel, "px_ha": 0.01}

    res: dict = {"method": "dNBR (B8A, B12)", "tolerance_m": TOLERANCE_M,
                 "generated": datetime.now().isoformat(timespec="seconds"), "areas": {}}
    names = list(data)
    for name in names:
        x = data[name]
        # bölge dışı eşik: diğer bölgelerin birleşik F1'ini en yükselten eşik
        others = [data[o] for o in names if o != name]
        d_o = np.concatenate([o["d"] for o in others])
        r_o = np.concatenate([o["ref"] for o in others])
        f1s = [confusion_metrics(d_o >= t, r_o)["f1"] for t in THRESHOLDS]
        t_oor = float(THRESHOLDS[int(np.argmax(f1s))])
        row = {"pre": x["sel"]["pre"]["date"], "post": x["sel"]["post"]["date"],
               "reference_ha": round(float(x["ref"].sum()) * x["px_ha"]),
               "threshold_out_of_region": t_oor}
        for label, t in (("fixed_0.10", 0.10), ("fixed_0.27", 0.27), ("out_of_region", t_oor)):
            pred = x["d"] >= t
            m = confusion_metrics(pred, x["ref"])
            m_far = confusion_metrics(pred[x["far"]], x["ref"][x["far"]])
            row[label] = m | {"predicted_ha": round(float(pred.sum()) * x["px_ha"]),
                              "f1_outside_edge_band": m_far["f1"], "iou_outside_edge_band": m_far["iou"]}
        sev = severity(x["d"])
        row["severity_ha_inside_reference"] = {
            k: round(float(((sev == i) & x["ref"]).sum()) * x["px_ha"]) for i, k in enumerate(KEY_BENSON)}
        res["areas"][name] = row
    all_d = np.concatenate([data[n]["d"] for n in names])
    all_r = np.concatenate([data[n]["ref"] for n in names])
    res["pooled_fixed_0.10"] = confusion_metrics(all_d >= 0.10, all_r)
    REPORT.write_text(json.dumps(res, indent=2), encoding="utf-8")
    for n, r in res["areas"].items():
        o = r["out_of_region"]
        print(f"{n}: EFFIS {r['reference_ha']} ha | eşik {r['threshold_out_of_region']:.2f} → "
              f"P {o['precision']:.2f} R {o['recall']:.2f} F1 {o['f1']:.2f} IoU {o['iou']:.2f} "
              f"(kenar bandı hariç F1 {o['f1_outside_edge_band']:.2f}), tahmin {o['predicted_ha']} ha")


if __name__ == "__main__":
    main()
