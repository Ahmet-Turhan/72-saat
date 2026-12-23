"""Siamese hasar sınıflandırıcısını xBD kesitleri üzerinde eğitir; sıcaklık (temperature) kalibrasyonu yapar.

Girdi: data/processed/xbd/*.npy + *.parquet (build_xbd_crops.py)
Çıktı: models/damage/<run>/ → best.pt, temperature.json, history.json, val/test metrikleri
Kullanım: uv run python -I scripts/train_damage.py [--epochs 20] [--run resnet34]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
import itertools

from saat72.damage.augment import augment
from saat72.damage.metrics import summary
from saat72.damage.model import SiameseDamageNet

DATA = ROOT / "data/processed/xbd"
SYNTH = ROOT / "data/processed/synthetic"  # build_synthetic.py


def load(extra: list[str] | None = None) -> tuple[np.ndarray, pd.DataFrame]:
    """xBD kesitleri; extra verilirse Türkiye ek kesitleri (kind ∈ extra) yalnız eğitim kümesine eklenir."""
    # Bellek: parçalar diskte (mmap) kalır, tek bir dizi önceden ayrılıp doldurulur (birleştirme kopyası yok)
    metas, xs = [], []
    for p in sorted(DATA.glob("*.parquet")):
        metas.append(pd.read_parquet(p))
        xs.append(np.load(p.with_suffix(".npy"), mmap_mode="r"))
    if extra:
        m = pd.read_parquet(SYNTH / "turkey.parquet")
        keep = m.kind.isin(extra).to_numpy()
        x = np.load(SYNTH / "turkey.npy", mmap_mode="r")[keep]
        area = (x[:, 6] > 0).sum((1, 2))  # maske pikseli (kesit ölçeğinde; alan ağırlığı yalnız testte kullanılır)
        xs.append(x)
        metas.append(pd.DataFrame({"disaster": "turkey-" + m.kind[keep].to_numpy(), "split": "train",
                                   "cls": m.cls[keep].to_numpy(), "area": area}))
    out = np.empty((sum(len(x) for x in xs), *xs[0].shape[1:]), dtype=np.uint8)
    i = 0
    for x in xs:
        out[i : i + len(x)] = x
        i += len(x)
    return out, pd.concat(metas, ignore_index=True)


@torch.no_grad()
def predict_logits(model, X: torch.Tensor, idx: np.ndarray, bs: int = 1024) -> torch.Tensor:
    model.eval()
    out = []
    for i in range(0, len(idx), bs):
        xb = X[idx[i : i + bs]].cuda(non_blocking=True).float() / 255
        with torch.autocast("cuda", dtype=torch.bfloat16):
            out.append(model(xb).float())
    return torch.cat(out)


def fit_temperature(logits: torch.Tensor, y: torch.Tensor) -> float:
    """Doğrulama setinde NLL'i en aza indiren tek bir sıcaklık değeri (Guo vd. 2017)."""
    t = torch.zeros(1, device=logits.device, requires_grad=True)  # log T
    opt = torch.optim.LBFGS([t], lr=0.1, max_iter=200)

    def step():
        opt.zero_grad()
        loss = F.cross_entropy(logits / t.exp(), y)
        loss.backward()
        return loss

    opt.step(step)
    return float(t.exp())


def ece(prob: np.ndarray, y: np.ndarray, bins: int = 15) -> float:
    """Beklenen kalibrasyon hatası: güven ile doğruluk arasındaki ortalama fark."""
    conf, pred = prob.max(1), prob.argmax(1)
    edges = np.linspace(0, 1, bins + 1)
    e = 0.0
    for lo, hi in itertools.pairwise(edges):
        m = (conf > lo) & (conf <= hi)
        if m.any():
            e += m.mean() * abs((pred[m] == y[m]).mean() - conf[m].mean())
    return float(e)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--bs", type=int, default=256)
    ap.add_argument("--lr", type=float, default=3e-4)
    ap.add_argument("--backbone", default="resnet34")
    ap.add_argument("--run", default="resnet34")
    ap.add_argument("--max-shift", type=int, default=8)
    ap.add_argument("--mask-shift", type=int, default=0, help="ayak izi–görüntü kayması artırımı (px)")
    ap.add_argument("--blur-post", type=float, default=0.0, help="sonrası çözünürlük düşürme olasılığı")
    ap.add_argument("--blur-pre", type=float, default=0.0, help="öncesi çözünürlük düşürme olasılığı")
    ap.add_argument("--seed", type=int, default=72)
    ap.add_argument("--extra", default="", help="Türkiye ek kesitleri: intact ve/veya synthetic (virgülle)")
    args = ap.parse_args()
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)
    out = ROOT / "models/damage" / args.run
    out.mkdir(parents=True, exist_ok=True)

    Xn, meta = load([k for k in args.extra.split(",") if k])
    X = torch.from_numpy(Xn)  # RAM'de uint8; batch'ler GPU'ya taşınır
    y = torch.from_numpy(meta.cls.to_numpy() - 1)  # 0..3
    split = {s: np.flatnonzero(meta.split.to_numpy() == s) for s in ("train", "val", "test")}
    print({k: len(v) for k, v in split.items()}, flush=True)

    # Sınıf ağırlığı: 1/sqrt(frekans) (aşırı ağırlıktan kaçınmak için karekök)
    freq = np.bincount(y[split["train"]].numpy(), minlength=4) / len(split["train"])
    w = torch.tensor(1 / np.sqrt(freq), dtype=torch.float32)
    w = (w / w.mean()).cuda()

    model = SiameseDamageNet(args.backbone).cuda().to(memory_format=torch.channels_last)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    steps = args.epochs * (len(split["train"]) // args.bs)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, args.lr, total_steps=steps, pct_start=0.1)

    best, history = -1.0, []
    for ep in range(args.epochs):
        model.train()
        t0, tot = time.time(), 0.0
        perm = rng.permutation(split["train"])
        for i in range(len(perm) // args.bs):
            b = perm[i * args.bs : (i + 1) * args.bs]
            xb = augment(X[b].cuda(non_blocking=True).float() / 255, args.max_shift, mask_shift=args.mask_shift,
                         blur_post=args.blur_post, blur_pre=args.blur_pre)
            yb = y[b].cuda()
            with torch.autocast("cuda", dtype=torch.bfloat16):
                loss = F.cross_entropy(model(xb.contiguous(memory_format=torch.channels_last)), yb,
                                       weight=w, label_smoothing=0.05)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            opt.step()
            sched.step()
            tot += loss.item()
        vl = predict_logits(model, X, split["val"])
        s = summary(y[split["val"]].numpy(), vl.argmax(1).cpu().numpy())
        rec = {"epoch": ep + 1, "loss": round(tot / (i + 1), 4), "val_macro_f1": s["macro_f1"],
               "val_harmonic_f1": s["harmonic_f1"], "val_f1": s["f1"], "sec": round(time.time() - t0)}
        history.append(rec)
        print(rec, flush=True)
        if s["macro_f1"] > best:
            best = s["macro_f1"]
            torch.save({"model": model.state_dict(), "backbone": args.backbone, "epoch": ep + 1}, out / "best.pt")
    (out / "history.json").write_text(json.dumps(history, indent=1))
    (out / "args.json").write_text(json.dumps(vars(args), indent=1))

    # En iyi modelle kalibrasyon (val) ve test değerlendirmesi
    model.load_state_dict(torch.load(out / "best.pt")["model"])
    vl = predict_logits(model, X, split["val"])
    yv = y[split["val"]].cuda()
    T = fit_temperature(vl, yv)
    pv_raw, pv_cal = F.softmax(vl, 1).cpu().numpy(), F.softmax(vl / T, 1).cpu().numpy()
    tl = predict_logits(model, X, split["test"])
    pt = F.softmax(tl / T, 1).cpu().numpy()
    yt = y[split["test"]].numpy()
    res = {
        "temperature": T,
        "val_ece_raw": ece(pv_raw, yv.cpu().numpy()), "val_ece_calibrated": ece(pv_cal, yv.cpu().numpy()),
        "test_ece": ece(pt, yt),
        "test_building": summary(yt, pt.argmax(1)),
        # Alan ağırlıklı = bina pikselleri üzerinden xView2 hasar F1'i (gerçek konumlandırma ile)
        "test_pixel": summary(yt, pt.argmax(1), weight=meta.area.to_numpy()[split["test"]]),
    }
    (out / "temperature.json").write_text(json.dumps({"temperature": T}))
    (out / "metrics.json").write_text(json.dumps(res, indent=1))
    np.save(out / "test_probs.npy", pt)
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
