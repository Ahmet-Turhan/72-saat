"""Referans yöntem (baseline): kesitlerden elle tanımlı değişim özellikleri.

Özellikler bina maskesi içinde ve çevresinde (bağlam) hesaplanır: renk istatistikleri, mutlak fark,
kenar yoğunluğu (Sobel) değişimi, öncesi/sonrası normalize korelasyon, bina alanı.
"""

from __future__ import annotations

import numpy as np
from scipy import ndimage as ndi


def _masked_mean(a: np.ndarray, m: np.ndarray) -> np.ndarray:
    return (a * m).sum((-2, -1)) / np.maximum(m.sum((-2, -1)), 1)


def features(X: np.ndarray) -> np.ndarray:
    """X: (N,7,H,W) uint8 → (N,F) float32."""
    x = X.astype(np.float32) / 255
    pre, post = x[:, 0:3], x[:, 3:6]
    m = (x[:, 6] > 0.5).astype(np.float32)
    ring = 1 - m
    gpre, gpost = pre.mean(1), post.mean(1)
    edge = lambda g: np.hypot(ndi.sobel(g, axis=-1), ndi.sobel(g, axis=-2))
    epre, epost = edge(gpre), edge(gpost)
    diff = np.abs(gpost - gpre)
    f = [
        _masked_mean(pre, m[:, None]), _masked_mean(post, m[:, None]),  # 3+3 renk ortalaması
        _masked_mean(pre**2, m[:, None]) - _masked_mean(pre, m[:, None]) ** 2,  # varyans
        _masked_mean(post**2, m[:, None]) - _masked_mean(post, m[:, None]) ** 2,
    ]
    sc = [
        _masked_mean(diff, m), _masked_mean(diff, ring),
        _masked_mean(epre, m), _masked_mean(epost, m), _masked_mean(epost - epre, m),
        _masked_mean(epost - epre, ring),
    ]
    # Bina içinde normalize çapraz korelasyon
    a = gpre - _masked_mean(gpre, m)[:, None, None]
    b = gpost - _masked_mean(gpost, m)[:, None, None]
    ncc = (a * b * m).sum((1, 2)) / np.sqrt((a * a * m).sum((1, 2)) * (b * b * m).sum((1, 2)) + 1e-6)
    sc += [ncc, np.log1p(m.sum((1, 2)))]
    return np.concatenate(f + [np.stack(sc, 1)], 1).astype(np.float32)
