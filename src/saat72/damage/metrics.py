"""Hasar sınıflandırma metrikleri (sınıf bazında F1, xView2 tarzı harmonik ortalama, karışıklık matrisi)."""

from __future__ import annotations

import numpy as np


def confusion(y_true, y_pred, n: int, weight=None) -> np.ndarray:
    """Satır: gerçek, sütun: tahmin. weight verilirse (ör. bina alanı) ağırlıklı sayım."""
    cm = np.zeros((n, n), dtype=float)
    np.add.at(cm, (np.asarray(y_true), np.asarray(y_pred)), 1.0 if weight is None else np.asarray(weight, float))
    return cm


def f1_per_class(cm: np.ndarray) -> np.ndarray:
    tp = np.diag(cm)
    prec = np.divide(tp, cm.sum(0), out=np.zeros_like(tp), where=cm.sum(0) > 0)
    rec = np.divide(tp, cm.sum(1), out=np.zeros_like(tp), where=cm.sum(1) > 0)
    return np.divide(2 * prec * rec, prec + rec, out=np.zeros_like(tp), where=(prec + rec) > 0)


def harmonic_f1(f1: np.ndarray) -> float:
    """xView2 hasar skoru: sınıf F1'lerinin harmonik ortalaması (bir sınıf 0 ise skor 0)."""
    f1 = np.asarray(f1, float)
    return 0.0 if (f1 <= 0).any() else float(len(f1) / (1.0 / f1).sum())


def summary(y_true, y_pred, n: int = 4, weight=None) -> dict:
    cm = confusion(y_true, y_pred, n, weight)
    f1 = f1_per_class(cm)
    return {"f1": f1.round(4).tolist(), "macro_f1": round(float(f1.mean()), 4),
            "harmonic_f1": round(harmonic_f1(f1), 4), "accuracy": round(float(np.trace(cm) / cm.sum()), 4),
            "confusion": cm.round(1).tolist()}
