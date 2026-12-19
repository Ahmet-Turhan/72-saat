"""Bina bazında öncesi/sonrası kesit (crop) üretimi.

xBD eğitiminde ve Türkiye çıkarımında aynı fonksiyon kullanılır: bina, boyutuyla orantılı bir bağlam
payıyla kare olarak kesilir ve sabit boyuta ölçeklenir. Böylece farklı çözünürlükteki görüntüler
(xBD ~0.5–0.8 m, Maxar Türkiye ~0.3–0.5 m) modelde benzer görünür.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from PIL import Image
from skimage.measure import label, regionprops

CROP_SIZE = 96  # model girdi boyutu (px)
CONTEXT = 2.0  # kesit kenarı = bina kenarı × CONTEXT
MIN_SIDE = 32  # küçük binalarda en küçük kesit kenarı (px, kaynak çözünürlükte)
MIN_AREA = 20  # bundan küçük bileşenler gürültü sayılır (px)


@dataclass
class Instance:
    cls: int  # xBD hasar sınıfı 1..4 (0: bilinmiyor / çıkarım)
    bbox: tuple[int, int, int, int]  # (r0, c0, r1, c1)
    area: int


def instances_from_damage_mask(mask: np.ndarray) -> list[tuple[Instance, np.ndarray]]:
    """xBD hasar maskesinden bina örnekleri çıkarır (her sınıf için 4-komşuluklu bağlı bileşenler).

    Not: aynı sınıftaki bitişik binalar tek örnek olarak birleşebilir (aynada poligon yok).
    """
    out = []
    for c in (1, 2, 3, 4):
        lab = label(mask == c, connectivity=1)
        for p in regionprops(lab):
            if p.area >= MIN_AREA:
                out.append((Instance(c, tuple(p.bbox), int(p.area)), lab == p.label))
    return out


def square_window(bbox: tuple[int, int, int, int], shape: tuple[int, int]) -> tuple[int, int, int]:
    """Binayı ortalayan kare pencere: (r0, c0, kenar). Görüntü dışına taşabilir (sıfırla doldurulur)."""
    r0, c0, r1, c1 = bbox
    side = max(round(max(r1 - r0, c1 - c0) * CONTEXT), MIN_SIDE)
    rc, cc = (r0 + r1) / 2, (c0 + c1) / 2
    return round(rc - side / 2), round(cc - side / 2), side


def _cut(a: np.ndarray, r0: int, c0: int, side: int) -> np.ndarray:
    # Sınır dışı bölgeler sıfır olacak şekilde kes
    h, w = a.shape[:2]
    out = np.zeros((side, side) + a.shape[2:], dtype=a.dtype)
    rs, cs = max(r0, 0), max(c0, 0)
    re, ce = min(r0 + side, h), min(c0 + side, w)
    if re > rs and ce > cs:
        out[rs - r0 : re - r0, cs - c0 : ce - c0] = a[rs:re, cs:ce]
    return out


def make_crop_from_labels(pre: np.ndarray, post: np.ndarray, labels: np.ndarray, label: int, bbox,
                          size: int = CROP_SIZE) -> np.ndarray:
    """Etiket rasterından (her bina bir tamsayı) kesit: tüm rasterı taramadan, sadece bina penceresinde çalışır."""
    r0, c0, side = square_window(bbox, labels.shape)
    lab = _cut(labels, r0, c0, side) == label
    p, q = _cut(pre[..., :3], r0, c0, side), _cut(post[..., :3], r0, c0, side)
    local = (bbox[0] - r0, bbox[1] - c0, bbox[2] - r0, bbox[3] - c0)
    return make_crop(p, q, lab, local, size)


def make_crop(pre: np.ndarray, post: np.ndarray, inst_mask: np.ndarray, bbox, size: int = CROP_SIZE) -> np.ndarray:
    """(7, size, size) uint8: öncesi RGB, sonrası RGB, bina maskesi (0/255)."""
    r0, c0, side = square_window(bbox, inst_mask.shape)
    chans = []
    for img in (pre, post):
        im = Image.fromarray(_cut(img[..., :3], r0, c0, side)).resize((size, size), Image.BILINEAR)
        chans.append(np.asarray(im).transpose(2, 0, 1))
    m = Image.fromarray(_cut(inst_mask.astype(np.uint8) * 255, r0, c0, side)).resize((size, size), Image.NEAREST)
    chans.append(np.asarray(m)[None])
    return np.concatenate(chans, axis=0)
