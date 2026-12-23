"""Yangın sonrası tek Sentinel-2 görüntüsünden yanık alanı segmentasyonu (U-Net, 12 bant).

Bant sırası: B01 B02 B03 B04 B05 B06 B07 B08 B8A B09 B11 B12, yansıtım 0..1 (CEMS Wildfire veri seti ve
scripts/fire_imagery.py çıktısı ×10⁻⁴ aynı düzende).
"""

from __future__ import annotations

import numpy as np
import torch

BANDS = ["B01", "B02", "B03", "B04", "B05", "B06", "B07", "B08", "B8A", "B09", "B11", "B12"]


def build_model(pretrained: bool = True) -> torch.nn.Module:
    import segmentation_models_pytorch as smp
    return smp.Unet("tu-resnet34", encoder_weights="imagenet" if pretrained else None, in_channels=len(BANDS), classes=1)


def normalize(x: np.ndarray, mean: np.ndarray, std: np.ndarray) -> np.ndarray:
    """(C,H,W) yansıtım → bant bazında standartlaştırılmış; NaN → 0."""
    x = np.nan_to_num(x.astype(np.float32), nan=0.0)
    return (np.clip(x, 0, 1.5) - mean[:, None, None]) / std[:, None, None]


def window_weights(size: int) -> np.ndarray:
    """Kayan pencere birleştirmesi için kenarlarda azalan ağırlık (dikiş izi olmasın)."""
    r = np.minimum(np.arange(size) + 1, np.arange(size)[::-1] + 1).astype(np.float32)
    w = np.minimum(r / (size / 4), 1.0)
    return np.outer(w, w)


@torch.no_grad()
def predict(model: torch.nn.Module, x: np.ndarray, size: int = 512, stride: int = 384,
            device: str = "cuda") -> np.ndarray:
    """Normalize edilmiş (C,H,W) görüntü → yanık olasılığı (H,W), kayan pencereyle."""
    h, w = x.shape[1:]
    ph, pw = max(size - h, 0), max(size - w, 0)
    xp = np.pad(x, ((0, 0), (0, ph), (0, pw)), mode="reflect")
    H, W = xp.shape[1:]
    out = np.zeros((H, W), np.float32)
    acc = np.zeros((H, W), np.float32)
    wt = window_weights(size)
    ys = list(range(0, H - size + 1, stride)) + ([H - size] if (H - size) % stride else [])
    xs = list(range(0, W - size + 1, stride)) + ([W - size] if (W - size) % stride else [])
    model.eval()
    for y0 in ys:
        for x0 in xs:
            t = torch.from_numpy(xp[None, :, y0:y0 + size, x0:x0 + size]).to(device)
            with torch.autocast(device_type="cuda", enabled=device == "cuda"):
                p = torch.sigmoid(model(t))[0, 0].float().cpu().numpy()
            out[y0:y0 + size, x0:x0 + size] += p * wt
            acc[y0:y0 + size, x0:x0 + size] += wt
    return (out / np.maximum(acc, 1e-6))[:h, :w]
