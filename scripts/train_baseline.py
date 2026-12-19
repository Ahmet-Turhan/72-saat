"""Referans yöntem: elle tanımlı değişim özellikleri + HistGradientBoosting (xBD kesitleri).

Çıktı: models/damage/baseline/ → model.joblib, metrics.json
Kullanım: uv run python -I scripts/train_baseline.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from train_damage import load

from saat72.damage.baseline import features
from saat72.damage.metrics import summary


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    out = ROOT / "models/damage/baseline"
    out.mkdir(parents=True, exist_ok=True)
    X, meta = load()
    # Özellikler parça parça hesaplanır (bellek)
    F = np.concatenate([features(X[i : i + 4096]) for i in range(0, len(X), 4096)])
    y = meta.cls.to_numpy() - 1
    s = meta.split.to_numpy()
    tr = s == "train"
    clf = HistGradientBoostingClassifier(max_iter=400, learning_rate=0.1, class_weight="balanced",
                                         early_stopping=True, validation_fraction=0.1, random_state=72)
    clf.fit(F[tr], y[tr])
    res = {}
    for name in ("val", "test"):
        m = s == name
        p = clf.predict(F[m])
        res[name + "_building"] = summary(y[m], p)
        res[name + "_pixel"] = summary(y[m], p, weight=meta.area.to_numpy()[m])
    joblib.dump(clf, out / "model.joblib")
    (out / "metrics.json").write_text(json.dumps(res, indent=1))
    print(json.dumps({k: {kk: v[kk] for kk in ("f1", "macro_f1", "harmonic_f1")} for k, v in res.items()}, indent=1))


if __name__ == "__main__":
    main()
