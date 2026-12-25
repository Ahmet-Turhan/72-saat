"""Araziden akış yolları: her hücrenin dereye göre yüksekliği (HAND) ve derenin yukarıdan topladığı alan.

Arazi: internetsiz haritadaki yükseklik karoları (z12, ~30 m; Mapzen/AWS). 2x2 hücrenin en alçağı alınır (~60 m).
Yöntem: denizden ve veri kenarından başlayan "priority flood" (Barnes ve ark. 2014): çukurlar dolar, her hücre aşağı komşusunu bilir.
Sınır: menfez, kanal ve set bilinmez; veri alanının dışından gelen su (Dalaman ve Eşen çayının yukarısı) eksik sayılır.
Çıktı: data/processed/pilot/drainage.npz (~2 dk). Kullanım: python -I scripts/build_drainage.py
"""

from __future__ import annotations

import heapq
import io
import math
import sqlite3
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DB, OUT = ROOT / "data/panel/altlik.db", ROOT / "data/processed/pilot/drainage.npz"
Z, F = 12, 2                       # karo düzeyi, küçültme
MIN_KM2 = (0.5, 2, 5, 20)          # dere sayılacak en küçük toplama alanı seçenekleri


def dem() -> tuple[np.ndarray, int, int]:
    con = sqlite3.connect(f"file:{DB.as_posix()}?mode=ro", uri=True)
    rows = con.execute("SELECT x, y, data FROM tile WHERE layer = 'dem' AND z = ?", (Z,)).fetchall()
    x0, y0 = min(r[0] for r in rows), min(r[1] for r in rows)
    w, h = max(r[0] for r in rows) - x0 + 1, max(r[1] for r in rows) - y0 + 1
    a = np.zeros((h * 256, w * 256), np.float32)
    for x, y, d in rows:
        t = np.array(Image.open(io.BytesIO(d)).convert("RGB")).astype(np.float32)
        a[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = t[..., 0] * 256 + t[..., 1] + t[..., 2] / 256 - 32768
    return a.reshape(a.shape[0] // F, F, a.shape[1] // F, F).min(axis=(1, 3)), x0, y0


def flood(z: np.ndarray) -> tuple[list[int], list[int], list[float]]:
    """Sıra (aşağıdan yukarı), her hücrenin aşağı komşusu ve doldurulmuş yükseklik. Dış çerçeve ve deniz çıkıştır."""
    h, w = z.shape
    flat, down, sea = z.ravel().tolist(), [-1] * z.size, (z <= 0).ravel()
    done = bytearray(sea.astype(np.uint8).tobytes())
    edge = np.zeros_like(z, bool)
    edge[0] = edge[-1] = edge[:, 0] = edge[:, -1] = True
    s = sea.reshape(h, w)
    coast = np.zeros_like(s)
    coast[1:] |= s[:-1]
    coast[:-1] |= s[1:]
    coast[:, 1:] |= s[:, :-1]
    coast[:, :-1] |= s[:, 1:]
    start = np.flatnonzero(((edge | coast) & ~s).ravel()).tolist()
    heap = [(flat[c], c) for c in start]
    for c in start:
        done[c] = 1
    heapq.heapify(heap)
    order, near = [], (-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1)
    isedge = edge.ravel().tolist()
    push, pop = heapq.heappush, heapq.heappop
    while heap:
        v, c = pop(heap)
        flat[c] = v
        order.append(c)
        if isedge[c]:
            continue                               # çerçeveden dışarı bakılmaz
        for k in near:
            n = c + k
            if not done[n]:
                done[n] = 1
                down[n] = c
                q = flat[n]
                push(heap, (max(v, q), n))
    return order, down, flat


def main() -> None:
    z, x0, y0 = dem()
    h, w = z.shape
    order, down, flat = flood(z)
    n = 2 ** Z * 256 / F
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y0 * 256 / F + np.arange(h) + 0.5) / n))))
    cell = (40075.017 * np.cos(np.radians(lat)) / n) ** 2
    acc = np.repeat(cell, w).tolist()
    for c in reversed(order):
        if down[c] >= 0:
            acc[down[c]] += acc[c]
    out = {"x0": x0, "y0": y0, "acc": np.array(acc, np.float32).reshape(h, w)}
    for a in MIN_KM2:
        base, size = [math.nan] * len(flat), [0.0] * len(flat)     # aşağıdaki ilk derenin yüksekliği ve toplama alanı
        for c in order:
            if acc[c] >= a:
                base[c], size[c] = flat[c], acc[c]
            elif down[c] >= 0:
                base[c], size[c] = base[down[c]], size[down[c]]
        out[f"hand_{a}"] = (z - np.array(base, np.float32).reshape(h, w)).astype(np.float32)
        out[f"size_{a}"] = np.array(size, np.float32).reshape(h, w)
    np.savez_compressed(OUT, **out)
    print(z.shape, "kara hücresi", len(order), "| en büyük havza km²", round(max(acc)), OUT.stat().st_size // 1_000_000, "MB")


if __name__ == "__main__":
    main()
