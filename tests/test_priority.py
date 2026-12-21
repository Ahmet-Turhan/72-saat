import numpy as np
import pytest

from saat72.priority.scoring import (
    access_score,
    combine_uncertainty,
    explain,
    normalize,
    top_k_overlap,
    weighted_geomean,
)


def test_normalize_robust_to_outlier_and_zero():
    x = np.array([0, 1, 2, 3, 1000.0])
    n = normalize(x, q=0.5)
    assert n[0] == 0 and n.max() == 1 and (n >= 0).all()
    assert normalize(np.zeros(3)).tolist() == [0, 0, 0]


def test_access_never_zero_and_monotonic():
    a = access_score(np.array([0, 100, 1000, np.nan]), 200)
    assert a[0] == 1 and np.all(np.diff(a[:3]) < 0) and (a > 0).all()
    assert a[3] <= a[2]  # yol bulunamayan hücre en kötü erişim


def test_geomean_weights_and_zero_component():
    c = {"damage": np.array([1.0, 0.25, 0.0]), "population": np.array([1.0, 1.0, 1.0])}
    s = weighted_geomean(c, {"damage": 1, "population": 1})
    assert s == pytest.approx([1.0, 0.5, 0.0])
    # ağırlığı 0 olan bileşen yok sayılır
    assert weighted_geomean(c, {"damage": 1, "population": 0}) == pytest.approx(c["damage"])


def test_explain_top_driver():
    c = {"damage": np.array([0.9, 0.1, 0.5]), "population": np.array([0.1, 0.9, 0.5])}
    e = explain(c, np.array([0.3, 0.3, 0.0]))
    assert e.top_driver.tolist() == ["damage", "population", ""]


def test_uncertainty_bounds_and_full_missing():
    u = combine_uncertainty({"model": np.array([0.0, 0.5, 0.2]), "no_image": np.array([0.0, 0.0, 1.0])},
                            {"model": 1.0, "no_image": 1.0})
    assert u == pytest.approx([0.0, 0.5, 1.0])


def test_top_k_overlap():
    a = np.arange(20.0)
    assert top_k_overlap(a, a, 10) == 1.0
    assert top_k_overlap(a, -a, 10) == 0.0
