"""Siamese bina hasar sınıflandırıcısı.

Öncesi ve sonrası kesit (RGB + bina maskesi) aynı kodlayıcıdan geçer; özellik haritaları ve farkları
birleştirilip 4 xBD sınıfına (hasarsız / az / ağır / yıkılmış) ayrılır.
"""

from __future__ import annotations

import timm
import torch
from torch import nn

NUM_CLASSES = 4
# ImageNet normalizasyonu (RGB); maske kanalı 0..1
MEAN = torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)
STD = torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)


class SiameseDamageNet(nn.Module):
    def __init__(self, backbone: str = "resnet34", pretrained: bool = True, dropout: float = 0.2):
        super().__init__()
        # 4 kanal: RGB + bina maskesi (timm ilk katmanı ön eğitimli ağırlıklardan uyarlar)
        self.encoder = timm.create_model(backbone, pretrained=pretrained, in_chans=4, num_classes=0, global_pool="")
        c = self.encoder.num_features
        self.fuse = nn.Sequential(nn.Conv2d(3 * c, 256, 1), nn.BatchNorm2d(256), nn.ReLU(inplace=True))
        self.head = nn.Sequential(nn.Dropout(dropout), nn.Linear(256, NUM_CLASSES))

    @staticmethod
    def prep(x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        """float (B,7,H,W) 0..1 → normalize edilmiş öncesi ve sonrası (B,4,H,W)."""
        mean, std = MEAN.to(x.device), STD.to(x.device)
        m = x[:, 6:7]
        pre = torch.cat([(x[:, 0:3] - mean) / std, m], 1)
        post = torch.cat([(x[:, 3:6] - mean) / std, m], 1)
        return pre, post

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        pre, post = self.prep(x)
        b = pre.shape[0]
        f = self.encoder(torch.cat([pre, post], 0))  # iki görüntü tek geçişte (paylaşılan ağırlık)
        fa, fb = f[:b], f[b:]
        z = self.fuse(torch.cat([fa, fb, fb - fa], 1))
        return self.head(z.mean((2, 3)))
