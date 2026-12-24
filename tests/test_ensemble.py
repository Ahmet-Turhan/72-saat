import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from ensemble_damage import fit_t, temper


def test_temper_keeps_class_and_sums_to_one():
    # sıcaklık olasılıkları keskinleştirir/yumuşatır ama tahmin edilen sınıfı değiştirmez
    p = np.random.default_rng(0).dirichlet(np.ones(4), 500)
    for t in (0.5, 1.0, 2.0):
        q = temper(p, t)
        assert np.allclose(q.sum(1), 1)
        assert (q.argmax(1) == p.argmax(1)).all()
    assert np.allclose(temper(p, 1.0), p, atol=1e-6)


def test_fit_t_sharpens_underconfident_probs():
    # aşırı yumuşatılmış (t=2) olasılıklardan doğru sıcaklık geri bulunur (~0.5)
    rng = np.random.default_rng(1)
    sharp = rng.dirichlet(np.full(4, 0.3), 4000)
    y = np.array([rng.choice(4, p=r) for r in sharp])
    t = fit_t(temper(sharp, 2.0), y)
    assert 0.4 < t < 0.6
