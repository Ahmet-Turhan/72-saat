"""Yanık alanı metrikleri ve dNBR şiddet sınıfları."""

from __future__ import annotations

import numpy as np

# Key & Benson (2006) dNBR sınıfları: alt sınırlar
KEY_BENSON = ("unburned", "low", "moderate_low", "moderate_high", "high")
_EDGES = np.array([0.10, 0.27, 0.44, 0.66])


def severity(dnbr: np.ndarray) -> np.ndarray:
    """dNBR → 0..4 şiddet sınıfı (0 = yanmamış)."""
    return np.digitize(dnbr, _EDGES).astype(np.uint8)


def confusion_metrics(pred: np.ndarray, ref: np.ndarray) -> dict:
    """İkili maske karşılaştırması (piksel)."""
    pred, ref = pred.astype(bool).ravel(), ref.astype(bool).ravel()
    tp = int((pred & ref).sum())
    fp = int((pred & ~ref).sum())
    fn = int((~pred & ref).sum())
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * p * r / (p + r) if p + r else 0.0
    iou = tp / (tp + fp + fn) if tp + fp + fn else 0.0
    return {"precision": round(p, 4), "recall": round(r, 4), "f1": round(f1, 4), "iou": round(iou, 4),
            "tp": tp, "fp": fp, "fn": fn}
