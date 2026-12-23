import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build_synthetic import CFG, paste


def test_paste_changes_only_post_near_footprint():
    # yapıştırma yalnız sonrası kanallarını ve bina çevresini değiştirir; öncesi ve maske aynı kalır
    rng = np.random.default_rng(0)
    crop = np.full((7, 96, 96), 120, np.uint8)
    crop[6] = 0
    crop[6, 36:60, 36:60] = 255  # 24 px bina, kesit = 2 × kenar
    rubble = rng.integers(0, 255, (80, 80, 3), dtype=np.uint8)
    out = paste(crop, 24, rubble, np.ones((80, 80), bool), rng, CFG["synthesis"])
    assert out is not None
    assert (out[0:3] == crop[0:3]).all() and (out[6] == crop[6]).all()
    diff = (out[3:6] != crop[3:6]).any(0)
    assert diff[36:60, 36:60].mean() > 0.9  # bina üstü değişti
    assert not diff[:20].any() and not diff[:, :20].any()  # uzak arka plan değişmedi


def test_paste_rejects_tiny_patch():
    crop = np.zeros((7, 96, 96), np.uint8)
    crop[6, 30:66, 30:66] = 255
    tiny = np.zeros((4, 4, 3), np.uint8)
    assert paste(crop, 200, tiny, np.ones((4, 4), bool), np.random.default_rng(0), CFG["synthesis"]) is None
