"""GPU üzerinde toplu (batch) veri artırımı. Girdi: uint8 → float (B,7,H,W), 0..1 aralığında."""

from __future__ import annotations

import torch
import torch.nn.functional as F


def _translate(x: torch.Tensor, max_px: float, mode: str) -> torch.Tensor:
    """Her örneği ±max_px içinde rastgele öteler (boş kalan kısım 0)."""
    b, c, h, w = x.shape
    d = (torch.rand(b, 2, device=x.device) * 2 - 1) * max_px
    theta = torch.zeros(b, 2, 3, device=x.device)
    theta[:, 0, 0] = theta[:, 1, 1] = 1
    theta[:, 0, 2], theta[:, 1, 2] = 2 * d[:, 0] / w, 2 * d[:, 1] / h
    grid = F.affine_grid(theta, (b, c, h, w), align_corners=False)
    return F.grid_sample(x, grid, mode=mode, align_corners=False)


def _degrade(x: torch.Tensor, prob: float, scales=(0.8, 0.65, 0.5)) -> torch.Tensor:
    """Çözünürlük düşürme: küçült-büyüt (ör. 0.77 m eğik çekim → 0.5 m ızgara bulanıklığı)."""
    b, _, h, w = x.shape
    pick = torch.randint(0, len(scales), (b,), device=x.device)
    on = torch.rand(b, device=x.device) < prob
    x = x.clone()
    for i, s in enumerate(scales):
        idx = (on & (pick == i)).nonzero(as_tuple=True)[0]
        if idx.numel():
            small = F.interpolate(x[idx], scale_factor=s, mode="bilinear", align_corners=False, antialias=True)
            x[idx] = F.interpolate(small, size=(h, w), mode="bilinear", align_corners=False)
    return x


def augment(x: torch.Tensor, max_shift: int = 8, jitter: float = 0.2, mask_shift: int = 0,
            blur_post: float = 0.0, blur_pre: float = 0.0) -> torch.Tensor:
    """mask_shift: ayak izi maskesini görüntülere göre ±px kaydır (ayak izi–görüntü kayması);
    blur_post / blur_pre: ilgili görüntüye çözünürlük düşürme uygulama olasılığı."""
    b = x.shape[0]
    # 1) Döndürme/çevirme: 8 kombinasyon, örnek bazında (öncesi, sonrası, maske birlikte)
    out = torch.empty_like(x)
    combo = torch.randint(0, 8, (b,), device=x.device)
    for c in range(8):
        idx = (combo == c).nonzero(as_tuple=True)[0]
        if idx.numel():
            t = torch.rot90(x[idx], c % 4, (2, 3))
            out[idx] = t.flip(3) if c >= 4 else t
    x = out
    # 2) Kayma artırımı: sonrası görüntüyü öncesine göre rastgele kaydır (hizalama hatasını taklit, D-008)
    if max_shift:
        x = torch.cat([x[:, :3], _translate(x[:, 3:6], max_shift, "bilinear"), x[:, 6:]], 1)
    # 2b) Maske kayması: ayak izi her iki görüntüye göre kayık (Türkiye'de ayak izleri birkaç metre kayık)
    if mask_shift:
        x = torch.cat([x[:, :6], _translate(x[:, 6:], mask_shift, "nearest")], 1)
    # 2c) Çözünürlük düşürme (sonrası görüntüler 0.77 m, eğik çekim)
    if blur_post:
        x = torch.cat([x[:, :3], _degrade(x[:, 3:6], blur_post), x[:, 6:]], 1)
    if blur_pre:
        x = torch.cat([_degrade(x[:, :3], blur_pre), x[:, 3:]], 1)
    # 3) Parlaklık/kontrast: öncesi ve sonrası bağımsız (farklı uydu, güneş açısı, mevsim)
    if jitter:
        parts = []
        for s in (slice(0, 3), slice(3, 6)):
            p = x[:, s]
            m = p.mean((1, 2, 3), keepdim=True)
            c = 1 + (torch.rand(b, 1, 1, 1, device=x.device) * 2 - 1) * jitter
            br = (torch.rand(b, 1, 1, 1, device=x.device) * 2 - 1) * jitter * 0.5
            parts.append(((p - m) * c + m + br).clamp(0, 1))
        x = torch.cat(parts + [x[:, 6:]], 1)
    return x
