import numpy as np

from saat72.damage.crops import (
    CROP_SIZE,
    instances_from_damage_mask,
    make_crop,
    square_window,
)


def test_instances_split_by_class_and_drop_noise():
    m = np.zeros((100, 100), np.uint8)
    m[10:20, 10:20] = 1  # hasarsız bina
    m[10:20, 20:30] = 4  # bitişik ama farklı sınıf → ayrı örnek
    m[50:52, 50:52] = 2  # 4 px gürültü → atılır
    inst = instances_from_damage_mask(m)
    assert sorted(i.cls for i, _ in inst) == [1, 4]
    assert all(mask.sum() == 100 for _, mask in inst)


def test_square_window_centered_with_context():
    r0, c0, side = square_window((40, 40, 60, 50), (200, 200))
    assert side == 40  # en uzun kenar 20 × 2
    assert (r0 + side / 2, c0 + side / 2) == (50, 45)


def test_crop_shape_and_padding_at_border():
    pre = np.full((64, 64, 3), 100, np.uint8)
    post = np.full((64, 64, 3), 200, np.uint8)
    mask = np.zeros((64, 64), bool)
    mask[0:10, 0:10] = True  # köşedeki bina: kesit görüntü dışına taşar
    crop = make_crop(pre, post, mask, (0, 0, 10, 10))
    assert crop.shape == (7, CROP_SIZE, CROP_SIZE) and crop.dtype == np.uint8
    assert crop[0, 0, 0] == 0 and crop[0, -1, -1] == 100  # taşan kısım sıfır
    assert crop[3, -1, -1] == 200
    assert set(np.unique(crop[6])) <= {0, 255} and crop[6].max() == 255


def test_crop_from_labels_matches_full_mask_crop():
    from saat72.damage.crops import make_crop_from_labels

    rng = np.random.default_rng(0)
    pre = rng.integers(0, 255, (120, 120, 3), dtype=np.uint8)
    post = rng.integers(0, 255, (120, 120, 3), dtype=np.uint8)
    labels = np.zeros((120, 120), np.int32)
    labels[5:30, 100:118] = 3  # kenara yakın bina
    labels[60:70, 60:75] = 7
    for lab, bbox in ((3, (5, 100, 30, 118)), (7, (60, 60, 70, 75))):
        a = make_crop(pre, post, labels == lab, bbox)
        b = make_crop_from_labels(pre, post, labels, lab, bbox)
        assert np.array_equal(a, b)
