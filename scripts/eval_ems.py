"""Türkiye tahminlerini Copernicus EMS (EMSR648) hasar derecelendirmesiyle karşılaştırır (D-002).

EMS 'builtUpA' poligonları çoğunlukla bina bloklarıdır (İslahiye medyanı ~4.600 m², içinde medyan 6 bina);
hasarlı yapılar genelde ayrı, küçük poligonlardır. Bu yüzden karşılaştırma birimi EMS poligonudur:
ağırlık merkezi poligonun içinde kalan binaların tahminleri iki kuralla birleştirilir:
  - max: en ağır bina (skor: en yüksek p(ağır+yıkılmış); sınıf: en ağır tahmin sınıfı)
  - area: alan ağırlıklı (skor: alan ağırlıklı ortalama p; sınıf: alan ağırlıklı en büyük sınıf)
Sınıf eşlemesi: destroyed→Destroyed, major→Damaged, minor→Possibly damaged, no-damage→No visible damage.
İkili: hasarlı = Damaged + Destroyed (ana); Possibly damaged dahil varyant ayrıca.
İçinde hiç bina olmayan EMS poligonları 'kapsanmayan' olarak sayılır.
Çıktı: reports/ems_validation.json, reports/ems_polygons_<kaynak>.csv
Kullanım: uv run python -I scripts/eval_ems.py --footprints microsoft
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from footprint_coverage import REGIONS, ems_buildings

from saat72.damage.metrics import summary
from saat72.regions import area

EMS_ORDER = ["No visible damage", "Possibly damaged", "Damaged", "Destroyed"]  # xBD 0..3 ile aynı sıra
XBD = ["no-damage", "minor-damage", "major-damage", "destroyed"]
POINT_TOL_M = 3.0  # nokta etiketlerinde ayak izi toleransı (m)
# ana metrik bölgeleri (role = "headline"); diğerleri ayrı raporlanır (D-007)
HEADLINE = [n for n in REGIONS.values() if area(n).headline]


def binary(y_true: np.ndarray, y_pred: np.ndarray, score: np.ndarray, pos_from: int) -> dict:
    t, p = y_true >= pos_from, y_pred >= pos_from
    tp, fp, fn = (t & p).sum(), (~t & p).sum(), (t & ~p).sum()
    prec, rec = tp / max(tp + fp, 1), tp / max(tp + fn, 1)
    return {"n": len(t), "n_pos": int(t.sum()), "precision": round(float(prec), 4), "recall": round(float(rec), 4),
            "f1": round(float(2 * prec * rec / max(prec + rec, 1e-9)), 4),
            "auc": round(float(roc_auc_score(t, score)), 4) if 0 < t.sum() < len(t) else None}


def _area_majority(w: pd.Series, cls: pd.Series) -> int:
    return int(pd.Series(w.to_numpy(), index=cls.to_numpy()).groupby(level=0).sum().idxmax())


def aggregate(aoi: str, pred: gpd.GeoDataFrame) -> tuple[pd.DataFrame, int]:
    """EMS poligonu başına birleştirilmiş tahminler; ikinci değer: içinde bina olmayan poligon sayısı."""
    ems = ems_buildings(aoi)
    crs = area(REGIONS[aoi]).crs
    ems = ems[ems.damage_gra.isin(EMS_ORDER)].to_crs(crs).reset_index(drop=True)
    ems["ems_id"] = np.arange(len(ems))
    ems["ems"] = ems.damage_gra.map(EMS_ORDER.index)
    b = pred.to_crs(crs)
    b["fp_area"] = b.area
    b["cls"] = b.pred.map(XBD.index)
    b["p_dmg"] = b.p_major + b.p_destroyed
    b["p_any"] = b.p_dmg + b.p_minor
    has_base = "b_pred" in b
    if has_base:
        b["b_cls"] = b.b_pred.map(XBD.index)
    if (ems.geom_type == "Point").all():
        # Bazı AOI'lerde (Kahramanmaraş) EMS binaları nokta: nokta, POINT_TOL_M tamponlu ayak izine bağlanır
        fb = b[["building_id", "geometry"]].assign(geometry=b.buffer(POINT_TOL_M))
        k = gpd.sjoin(ems[["ems_id", "geometry"]], fb, predicate="within").drop_duplicates("ems_id")
        j = b.merge(pd.DataFrame(k[["ems_id", "building_id"]]), on="building_id").merge(
            pd.DataFrame(ems[["ems_id", "ems"]]), on="ems_id")
    else:
        pts = b.assign(geometry=b.centroid)
        j = gpd.sjoin(pts, ems[["ems_id", "ems", "geometry"]], predicate="within")
    rows = []
    for eid, g in j.groupby("ems_id"):
        w = g["fp_area"] / g["fp_area"].sum()
        r = {"ems_id": eid, "ems": int(g.ems.iloc[0]), "n_buildings": len(g),
             "max_cls": int(g.cls.max()), "max_score": float(g.p_dmg.max()), "max_score_any": float(g.p_any.max()),
             "area_cls": _area_majority(w, g.cls), "area_score": float((w * g.p_dmg).sum()),
             "area_score_any": float((w * g.p_any).sum())}
        if "disagreement" in g:  # belirsizlik sinyalleri (D-026 testi)
            u = 1 - (1 - g.entropy) * (1 - g.disagreement / 0.5)
            r |= {"area_entropy": float((w * g.entropy).sum()), "area_disagreement": float((w * g.disagreement).sum()),
                  "area_unc_combined": float((w * u).sum())}
        if has_base:
            r |= {"b_max_cls": int(g.b_cls.max()), "b_max_score": float(g.b_p_damaged.max()),
                  "b_area_cls": _area_majority(w, g.b_cls), "b_area_score": float((w * g.b_p_damaged).sum())}
        rows.append(r)
    return pd.DataFrame(rows), len(ems) - len(rows)


def evaluate(df: pd.DataFrame) -> dict:
    y = df.ems.to_numpy()
    out = {"n_polygons": len(df)}
    for rule in ("max", "area"):
        cls, sc = df[f"{rule}_cls"].to_numpy(), df[f"{rule}_score"].to_numpy()
        out[rule] = {"classes": summary(y, cls), "binary": binary(y, cls, sc, 2),
                     "binary_incl_possibly": binary(y, cls, df[f"{rule}_score_any"].to_numpy(), 1)}
        if f"b_{rule}_cls" in df:
            bc = df[f"b_{rule}_cls"].to_numpy()
            out[rule]["baseline_classes"] = summary(y, bc)
            out[rule]["baseline_binary"] = binary(y, bc, df[f"b_{rule}_score"].to_numpy(), 2)
    return out


def best_threshold(y_pos: np.ndarray, score: np.ndarray) -> float:
    """İkili F1'i en yükselten eşik (aday eşikler: skor yüzdelikleri)."""
    cands = np.unique(np.quantile(score, np.linspace(0.01, 0.99, 99)))
    f1 = [2 * (y_pos & (score >= t)).sum() / max((score >= t).sum() + y_pos.sum(), 1) for t in cands]
    return float(cands[int(np.argmax(f1))])


def out_of_region(allp: pd.DataFrame, col: str) -> dict:
    """Bölge dışı eşik: her ana bölgenin eşiği diğer ana bölgelerde seçilir; Kahramanmaraş için üç ana bölgede.

    Değerlendirme etiketine sızıntı olmadan, xBD'ye göre ayarlı karar eşiğinin Türkiye'ye uyarlanmış hâli.
    """
    res, pooled = {}, []
    for region in allp.region.unique():
        train = allp[allp.region.isin(HEADLINE) & (allp.region != region)]
        test = allp[allp.region == region]
        t = best_threshold(train.ems.to_numpy() >= 2, train[col].to_numpy())
        y = test.ems.to_numpy()
        pred = np.where(test[col].to_numpy() >= t, 2, 0)
        res[region] = {"threshold": round(t, 4)} | binary(y, pred, test[col].to_numpy(), 2)
        if region in HEADLINE:
            pooled.append((y, pred, test[col].to_numpy()))
    y, pred, sc = (np.concatenate(a) for a in zip(*pooled, strict=True))
    res["headline"] = binary(y, pred, sc, 2)
    return res


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--footprints", choices=["microsoft", "osm"], required=True)
    ap.add_argument("--run", default="", help="repredict_turkey.py çıktısı (boş: ilk model)")
    args = ap.parse_args()
    suffix = f"_{args.run}" if args.run else ""
    parts, res = [], {}
    for aoi, region in REGIONS.items():
        f = ROOT / f"data/processed/damage/{region}_{args.footprints}{suffix}.geojson"
        if not f.exists():
            continue
        df, uncovered = aggregate(aoi, gpd.read_file(f))
        df["region"] = region
        parts.append(df)
        res[region] = evaluate(df) | {"uncovered_polygons": uncovered}
    allp = pd.concat(parts, ignore_index=True)
    head = allp[allp.region.isin(HEADLINE)]
    if head.region.nunique() > 1:
        res["headline"] = evaluate(head)
        res["out_of_region_threshold"] = {"model": out_of_region(allp, "area_score")}
        if "b_area_score" in allp:
            res["out_of_region_threshold"]["baseline"] = out_of_region(allp, "b_area_score")
    allp.to_csv(ROOT / f"reports/ems_polygons_{args.footprints}{suffix}.csv", index=False)
    out = ROOT / "reports/ems_validation.json"
    old = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
    old[args.footprints + suffix] = res
    out.write_text(json.dumps(old, indent=1, ensure_ascii=False), encoding="utf-8")
    for k, v in res.items():
        if k == "out_of_region_threshold":
            for who, r in v.items():
                print(f"bölge dışı eşik [{who}]: " + " | ".join(
                    f"{reg} F1 {m['f1']:.3f} (P {m['precision']:.2f} R {m['recall']:.2f})" for reg, m in r.items()))
            continue
        for rule in ("max", "area"):
            r = v[rule]
            b = r["binary"]
            line = (f"{k:14s} {rule:4s} n={b['n']:5d} pos={b['n_pos']:4d} | ikili P {b['precision']:.2f} "
                    f"R {b['recall']:.2f} F1 {b['f1']:.3f} AUC {b['auc']} | sınıf macro-F1 {r['classes']['macro_f1']:.3f}")
            if "baseline_binary" in r:
                bb = r["baseline_binary"]
                line += f" || base F1 {bb['f1']:.3f} AUC {bb['auc']} macro-F1 {r['baseline_classes']['macro_f1']:.3f}"
            print(line)


if __name__ == "__main__":
    main()
