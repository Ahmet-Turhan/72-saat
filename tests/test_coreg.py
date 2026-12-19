import numpy as np
from scipy.ndimage import gaussian_filter
from scipy.ndimage import shift as ndi_shift

from saat72.damage.coreg import apply_shift, estimate_shift


def _texture(seed: int = 0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    g = gaussian_filter(rng.random((200, 200)), 2)
    g = (g - g.min()) / (g.max() - g.min()) * 255
    return np.repeat(g[..., None], 3, -1).astype(np.uint8)


def test_recovers_known_shift():
    pre = _texture()
    post = np.stack([ndi_shift(pre[..., c].astype(float), (6.0, -9.0), order=1) for c in range(3)], -1).astype(np.uint8)
    s, before, after, ok = estimate_shift(pre, post)
    assert ok and after > before
    assert np.allclose(s, (6.0, -9.0), atol=0.5)
    aligned = apply_shift(pre, s)
    assert np.abs(aligned[30:-30, 30:-30].astype(int) - post[30:-30, 30:-30]).mean() < 5


def test_unrelated_images_flagged_unreliable():
    _, _, after, ok = estimate_shift(_texture(1), _texture(2))
    assert not ok and after < 0.3
