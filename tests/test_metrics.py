import numpy as np
import pytest

from saat72.damage.metrics import confusion, f1_per_class, harmonic_f1, summary


def test_perfect_prediction():
    y = [0, 1, 2, 3, 3]
    s = summary(y, y)
    assert s["f1"] == [1.0, 1.0, 1.0, 1.0] and s["harmonic_f1"] == 1.0 and s["accuracy"] == 1.0


def test_known_f1_values():
    cm = confusion([0, 0, 1, 1], [0, 1, 1, 1], 2)
    # sınıf 0: P=1, R=0.5 → F1=2/3; sınıf 1: P=2/3, R=1 → F1=0.8
    assert f1_per_class(cm) == pytest.approx([2 / 3, 0.8])


def test_harmonic_zero_when_any_class_zero():
    assert harmonic_f1([0.9, 0.0, 0.8]) == 0.0


def test_area_weighting_equals_pixel_count():
    cm = confusion([0, 1], [0, 0], 2, weight=[10, 30])
    assert cm.tolist() == [[10, 0], [30, 0]]
    assert np.isclose(summary([0, 1], [0, 0], 2, weight=[10, 30])["accuracy"], 0.25)
