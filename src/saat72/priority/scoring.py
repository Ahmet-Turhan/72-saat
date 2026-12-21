"""Hücre öncelik ve belirsizlik skorları (saf fonksiyonlar, test edilebilir).

Öncelik = ağırlıklı geometrik ortalama: Π x_i^(w_i / Σw), x_i ∈ [0, 1] normalize bileşenler.
Bir bileşen 0 ise öncelik 0 olur (ör. hasar ya da nüfus yoksa). Erişim hiçbir zaman 0 olmaz
(üstel azalma), böylece kopuk hücreler listeden düşmez, geriler (erişim seçeneği A).
Belirsizlik öncelikten ayrıdır (D-003): kaynakların olasılıksal "veya" birleşimi.
"""

from __future__ import annotations

import numpy as np
import pandas as pd


def normalize(x: np.ndarray, q: float = 0.99) -> np.ndarray:
    """0..1 ölçek: q yüzdeliğine bölünüp 1'de kırpılır (tek bir aşırı hücre ölçeği bozmasın)."""
    x = np.asarray(x, float)
    pos = x[x > 0]
    if pos.size == 0:
        return np.zeros_like(x)
    ref = np.quantile(pos, q)
    return np.clip(x / ref, 0, 1) if ref > 0 else np.zeros_like(x)


def access_score(dist_m: np.ndarray, scale_m: float) -> np.ndarray:
    """Erişim: yola uzaklık arttıkça üstel azalır; 0 m → 1, scale_m → 0.37. Uzaklık yoksa (NaN) en düşük kabul edilir."""
    d = np.nan_to_num(np.asarray(dist_m, float), nan=10 * scale_m)
    return np.exp(-d / scale_m)


def weighted_geomean(components: dict[str, np.ndarray], weights: dict[str, float]) -> np.ndarray:
    names = [k for k in components if weights.get(k, 0) > 0]
    wsum = sum(weights[k] for k in names)
    out = np.ones_like(np.asarray(components[names[0]], float))
    for k in names:
        out = out * np.power(np.clip(components[k], 0, 1), weights[k] / wsum)
    return out


def explain(components: dict[str, np.ndarray], score: np.ndarray) -> pd.DataFrame:
    """Gerekçe: her bileşenin bölge içi yüzdeliği (skoru > 0 hücreler arasında) ve en baskın bileşen."""
    df = pd.DataFrame({k: np.asarray(v, float) for k, v in components.items()})
    active = score > 0
    pct = pd.DataFrame(index=df.index)
    for k in df:
        pct[k + "_pct"] = 0.0
        if active.any():
            pct.loc[active, k + "_pct"] = df.loc[active, k].rank(pct=True).round(3)
    pct["top_driver"] = pct.idxmax(axis=1).str.replace("_pct", "", regex=False)
    pct.loc[~active, "top_driver"] = ""
    return pct


def combine_uncertainty(parts: dict[str, np.ndarray], weights: dict[str, float]) -> np.ndarray:
    """U = 1 − Π (1 − w_k·u_k), u_k ∈ [0,1]. Herhangi bir kaynak tam belirsizse (w=1, u=1) U = 1."""
    keep = np.ones_like(np.asarray(next(iter(parts.values())), float))
    for k, u in parts.items():
        keep = keep * (1 - weights.get(k, 1.0) * np.clip(np.nan_to_num(u, nan=1.0), 0, 1))
    return 1 - keep


def top_k_overlap(a: np.ndarray, b: np.ndarray, k: int = 10) -> float:
    """İki skor vektörünün ilk k hücresinin ortak oranı."""
    ta, tb = set(np.argsort(-a)[:k]), set(np.argsort(-b)[:k])
    return len(ta & tb) / k
