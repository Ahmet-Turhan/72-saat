"""Öncesi/sonrası görüntü hizalama (co-registration, D-008).

Blok bazında öteleme: faz korelasyonu (Hann penceresi) ile alt-piksel kayma tahmini, normalize çapraz
korelasyon (NCC) ile kalite kontrolü. Güvenilmeyen bloklarda bölge medyan kayması kullanılır.
"""

from __future__ import annotations

import numpy as np
from scipy.ndimage import shift as ndi_shift
from skimage.registration import phase_cross_correlation

MIN_NCC = 0.3  # hizalama sonrası en düşük korelasyon
MAX_SHIFT_PX = 60  # 0.5 m'de 30 m; daha büyüğü hatalı eşleşme sayılır


def gray(a: np.ndarray) -> np.ndarray:
    """(H,W,3) → standartlaştırılmış gri görüntü."""
    g = a[..., :3].astype(np.float32).mean(-1)
    return (g - g.mean()) / (g.std() + 1e-6)


def ncc(a: np.ndarray, b: np.ndarray, margin: int = 20) -> float:
    m = (slice(margin, -margin), slice(margin, -margin))
    a, b = a[m] - a[m].mean(), b[m] - b[m].mean()
    return float((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + 1e-6))


def estimate_shift(pre: np.ndarray, post: np.ndarray) -> tuple[np.ndarray, float, float, bool]:
    """Öncesi görüntünün sonrasına göre kayması (dy, dx piksel).

    Döner: (kayma, ncc_önce, ncc_sonra, güvenilir_mi). Kayma öncesi görüntüye uygulanır.
    """
    gpre, gpost = gray(pre), gray(post)
    hann = np.outer(np.hanning(gpre.shape[0]), np.hanning(gpre.shape[1]))
    s, _, _ = phase_cross_correlation(gpost * hann, gpre * hann, upsample_factor=10)
    before = ncc(gpost, gpre)
    after = ncc(gpost, ndi_shift(gpre, s, order=1))
    ok = after >= MIN_NCC and after >= before - 0.01 and np.hypot(*s) <= MAX_SHIFT_PX
    return s, before, after, bool(ok)


def apply_shift(img: np.ndarray, s: np.ndarray) -> np.ndarray:
    """(H,W,C) uint8 görüntüyü (dy,dx) kadar kaydırır (bilineer)."""
    out = np.stack([ndi_shift(img[..., c].astype(np.float32), s, order=1) for c in range(img.shape[-1])], -1)
    return out.clip(0, 255).astype(np.uint8)
