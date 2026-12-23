"""Yanık alanı modeli: CEMS Wildfire (Avrupa, EMS etiketli) ile eğitim, Muğla 2021'de EFFIS'e karşı test.

Model yalnız yangın sonrası görüntüyü görür (veri setinde öncesi yok). Bulut maskesi (CM) ve boş pikseller
kayıptan çıkarılır. En iyi dönem ve eşik CEMS doğrulama kümesinde seçilir; Muğla'ya hiç dokunulmaz.
Muğla karşılaştırması dNBR referans yöntemiyle aynı geçerli piksel maskesi ve aynı EFFIS referansıyla yapılır.

Çıktı: models/burned_unet.pt, data/processed/fire/<bölge>_burnprob.tif, reports/fire_model.json
Kullanım: python -I scripts/train_burned.py [--epochs 30] [--eval-only]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import rasterio
import torch
from rasterio.features import rasterize
from rasterio.windows import Window
from torch.utils.data import DataLoader, Dataset

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from fire_baseline import BAD_SCL, load, nbr, reference

from saat72.fire.burnmodel import build_model, normalize, predict
from saat72.fire.metrics import confusion_metrics
from saat72.regions import areas

DATA = ROOT / "data/raw/wildfires_cems/extracted"
CKPT = ROOT / "models/burned_unet.pt"
REPORT = ROOT / "reports/fire_model.json"
CROP = 256
THRESHOLDS = np.round(np.arange(0.1, 0.91, 0.05), 2)


def samples(split: str) -> list[Path]:
    """Her örnek: <ad>_S2L2A.tif ve <ad>_DEL.tif bulunan klasör."""
    out = []
    for f in sorted((DATA / split).rglob("*_S2L2A.tif")):
        if Path(str(f).replace("_S2L2A.tif", "_DEL.tif")).exists():
            out.append(f)
    return out


CACHE = ROOT / "data/processed/cems_cache"


def cache_paths(f: Path) -> tuple[Path, Path]:
    rel = f.relative_to(DATA).with_suffix("")
    return CACHE / f"{rel}_x.npy", CACHE / f"{rel}_lab.npy"


def read_sample(f: Path, win: Window | None = None) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """görüntü (12,H,W), etiket (H,W) ve geçerli piksel maskesi (bulutsuz, boş değil).

    Kaynak GeoTIFF'ler sıkıştırılmış ve şerit düzeninde (rastgele kesit okumak yavaş); ilk okumada
    sıkıştırmasız .npy önbelleğe (float16 yansıtım, etiket: 0/1, 255 = geçersiz) yazılır, sonra bellek
    eşlemeli (mmap) okunur.
    """
    xp, lp = cache_paths(f)
    if not xp.exists():
        x, y, v = read_tif(f)
        xp.parent.mkdir(parents=True, exist_ok=True)
        np.save(lp, np.where(v, y, 255).astype(np.uint8))
        np.save(xp, np.nan_to_num(x).astype(np.float16))
    xa, la = np.load(xp, mmap_mode="r"), np.load(lp, mmap_mode="r")
    if win is not None:
        r0, c0 = int(win.row_off), int(win.col_off)
        xa = xa[:, r0:r0 + int(win.height), c0:c0 + int(win.width)]
        la = la[r0:r0 + int(win.height), c0:c0 + int(win.width)]
    lab = np.asarray(la)
    return np.asarray(xa, dtype=np.float32), (lab == 1).astype(np.float32), lab != 255


def read_tif(f: Path, win: Window | None = None) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """GeoTIFF'ten doğrudan okuma (önbellek üretimi için)."""
    with rasterio.open(f) as s:
        x = s.read(window=win).astype(np.float32)
    with rasterio.open(str(f).replace("_S2L2A.tif", "_DEL.tif")) as s:
        y = s.read(1, window=win)
    cm = Path(str(f).replace("_S2L2A.tif", "_CM.tif"))
    cloud = np.zeros_like(y, bool)
    if cm.exists():
        with rasterio.open(cm) as s:
            cloud = s.read(1, window=win) == 1
    valid = ~cloud & np.isfinite(x).all(0) & (np.abs(x).sum(0) > 0) & (y <= 1)
    return x, (y == 1).astype(np.float32), valid


def band_stats(files: list[Path], n: int = 60, seed: int = 0) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    vals = []
    for f in rng.choice(files, min(n, len(files)), replace=False):
        x, _, v = read_sample(f)
        px = x[:, v]
        vals.append(px[:, rng.choice(px.shape[1], min(20000, px.shape[1]), replace=False)] if px.shape[1] else px)
    a = np.clip(np.concatenate(vals, 1), 0, 1.5)
    return a.mean(1).astype(np.float32), (a.std(1) + 1e-6).astype(np.float32)


class Crops(Dataset):
    """Rastgele 256 px kesitler; yanık içeren kesitlere öncelik (yarısı yanık pikseli içerir)."""

    def __init__(self, files: list[Path], mean: np.ndarray, std: np.ndarray, n: int, seed: int = 0):
        self.files, self.mean, self.std, self.n, self.seed = files, mean, std, n, seed
        self.shapes = [np.load(cache_paths(f)[1], mmap_mode="r").shape for f in files]

    def __len__(self) -> int:
        return self.n

    def __getitem__(self, i: int):
        # süreç tohumu (torch: dönem ve işçi başına farklı, manual_seed ile tekrarlanabilir) + örnek indisi
        rng = np.random.default_rng((self.seed, torch.initial_seed() % 2**32, i))
        for _ in range(10):
            k = rng.integers(len(self.files))
            h, w = self.shapes[k]
            y0 = rng.integers(0, max(h - CROP, 0) + 1)
            x0 = rng.integers(0, max(w - CROP, 0) + 1)
            x, y, v = read_sample(self.files[k], Window(x0, y0, min(CROP, w), min(CROP, h)))
            if v.mean() > 0.5 and (y[v].any() or rng.random() < 0.5):
                break
        x = normalize(x, self.mean, self.std)
        ph, pw = CROP - x.shape[1], CROP - x.shape[2]   # küçük görüntüler: kenar doldurma (kayba girmez)
        if ph or pw:
            x = np.pad(x, ((0, 0), (0, ph), (0, pw)))
            y = np.pad(y, ((0, ph), (0, pw)))
            v = np.pad(v, ((0, ph), (0, pw)))
        r = rng.integers(4)                          # artırım: döndürme + aynalama
        x, y, v = np.rot90(x, r, (1, 2)), np.rot90(y, r), np.rot90(v, r)
        if rng.random() < 0.5:
            x, y, v = x[:, :, ::-1], y[:, ::-1], v[:, ::-1]
        return (torch.from_numpy(x.copy()), torch.from_numpy(y.copy())[None],
                torch.from_numpy(v.copy().astype(np.float32))[None])


def loss_fn(logit: torch.Tensor, y: torch.Tensor, v: torch.Tensor) -> torch.Tensor:
    """Maskeli BCE + Dice."""
    bce = torch.nn.functional.binary_cross_entropy_with_logits(logit, y, reduction="none")
    bce = (bce * v).sum() / v.sum().clamp(min=1)
    p = torch.sigmoid(logit) * v
    dice = 1 - (2 * (p * y).sum() + 1) / (p.sum() + (y * v).sum() + 1)
    return bce + dice


def evaluate(model, files: list[Path], mean, std) -> dict:
    """Tüm görüntülerde piksel düzeyi, eşiklere göre F1 (birleşik)."""
    tp = np.zeros(len(THRESHOLDS))
    fp = np.zeros(len(THRESHOLDS))
    fn = np.zeros(len(THRESHOLDS))
    for f in files:
        x, y, v = read_sample(f)
        p = predict(model, normalize(x, mean, std))[v]
        yy = y[v].astype(bool)
        for i, t in enumerate(THRESHOLDS):
            q = p >= t
            tp[i] += (q & yy).sum()
            fp[i] += (q & ~yy).sum()
            fn[i] += (~q & yy).sum()
    f1 = 2 * tp / np.maximum(2 * tp + fp + fn, 1)
    i = int(np.argmax(f1))
    return {"best_threshold": float(THRESHOLDS[i]), "f1_best": round(float(f1[i]), 4),
            "f1_at_0.5": round(float(f1[list(THRESHOLDS).index(0.5)]), 4),
            "iou_best": round(float(tp[i] / max(tp[i] + fp[i] + fn[i], 1)), 4)}


def train(args) -> None:
    tr, va = samples("train"), samples("val")
    print(f"eğitim {len(tr)} görüntü, doğrulama {len(va)}", flush=True)
    for f in tr + va:   # önbelleği bir kez üret (işçiler yalnız okur)
        read_sample(f, Window(0, 0, 1, 1))
    mean, std = band_stats(tr)
    dev = "cuda"
    model = build_model().to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    steps = args.epochs * (args.crops // args.batch)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=args.lr, total_steps=steps, pct_start=0.1)
    scaler = torch.amp.GradScaler()
    dl = DataLoader(Crops(tr, mean, std, args.crops), batch_size=args.batch, shuffle=True, num_workers=args.workers,
                    drop_last=True, persistent_workers=args.workers > 0)
    best, hist = -1.0, []
    CKPT.parent.mkdir(parents=True, exist_ok=True)
    for ep in range(args.epochs):
        model.train()
        t0, tot = time.time(), 0.0
        for x, y, v in dl:
            x, y, v = x.to(dev), y.to(dev), v.to(dev)
            with torch.autocast(device_type="cuda"):
                loss = loss_fn(model(x).float(), y, v)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            sched.step()
            tot += loss.item()
        ev = evaluate(model, va, mean, std)
        hist.append({"epoch": ep + 1, "loss": round(tot / len(dl), 4), **ev, "seconds": round(time.time() - t0)})
        print(json.dumps(hist[-1]), flush=True)
        if ev["f1_best"] > best:
            best = ev["f1_best"]
            torch.save({"state": model.state_dict(), "mean": mean, "std": std, "threshold": ev["best_threshold"],
                        "epoch": ep + 1, "val": ev}, CKPT)
    rep = json.loads(REPORT.read_text(encoding="utf-8")) if REPORT.exists() else {}
    rep["training"] = {"train_images": len(tr), "val_images": len(va), "epochs": args.epochs, "crops_per_epoch": args.crops,
                       "history": hist}
    REPORT.write_text(json.dumps(rep, indent=1), encoding="utf-8")


def evaluate_all() -> None:
    ck = torch.load(CKPT, map_location="cuda", weights_only=False)
    model = build_model(pretrained=False).cuda()
    model.load_state_dict(ck["state"])
    mean, std, thr = ck["mean"], ck["std"], ck["threshold"]
    rep = json.loads(REPORT.read_text(encoding="utf-8")) if REPORT.exists() else {}
    rep["selected"] = {"epoch": ck["epoch"], "threshold": thr, "val": ck["val"]}
    te = samples("test")
    if te:
        rep["cems_test"] = evaluate(model, te, mean, std) | {"images": len(te)}
        tp = fp = fn = 0  # seçilen (doğrulama) eşiğiyle test
        for f in te:
            x, y, v = read_sample(f)
            q = predict(model, normalize(x, mean, std))[v] >= thr
            yy = y[v].astype(bool)
            tp, fp, fn = tp + (q & yy).sum(), fp + (q & ~yy).sum(), fn + (~q & yy).sum()
        rep["cems_test"]["f1_at_val_threshold"] = round(float(2 * tp / max(2 * tp + fp + fn, 1)), 4)
        print("CEMS test", rep["cems_test"], flush=True)

    out = ROOT / "data/processed/fire"
    rep["mugla"] = {}
    base = json.loads((ROOT / "reports/fire_baseline.json").read_text(encoding="utf-8"))["areas"]
    for name, area in areas("wildfire").items():
        sel = json.loads((ROOT / f"data/raw/s2/{name}/selection.json").read_text(encoding="utf-8"))["selected"]
        b, prof = load(name)
        x = np.stack([b["post"][k] for k in ("B01", "B02", "B03", "B04", "B05", "B06", "B07", "B08", "B8A", "B09",
                                              "B11", "B12")]).astype(np.float32)
        x = np.where(x == -9999, np.nan, x / 10000)
        p = predict(model, normalize(x, mean, std))
        with rasterio.open(out / f"{name}_burnprob.tif", "w", **(prof | {"count": 1, "dtype": "uint8", "nodata": 255})) as dst:
            dst.write(np.round(p * 100).astype(np.uint8), 1)
        d = nbr(b["pre"]) - nbr(b["post"])   # dNBR ile aynı geçerli piksel maskesi
        valid = np.isfinite(d) & ~np.isin(b["pre"]["SCL"], BAD_SCL) & ~np.isin(b["post"]["SCL"], BAD_SCL)
        valid &= rasterize([area.polygon(prof["crs"])], d.shape, transform=prof["transform"], fill=0,
                           default_value=1, dtype="uint8").astype(bool)
        ref, near = reference(area, prof, sel["pre"]["utc"], sel["post"]["utc"])
        pred = p[valid] >= thr
        m = confusion_metrics(pred, ref[valid])
        far = ~near[valid]
        rep["mugla"][name] = m | {"f1_outside_edge_band": confusion_metrics(pred[far], ref[valid][far])["f1"],
                                  "predicted_ha": round(float(pred.sum()) * 0.01),
                                  "dnbr_f1": base[name]["out_of_region"]["f1"]}
        print(name, rep["mugla"][name], flush=True)
    REPORT.write_text(json.dumps(rep, indent=1), encoding="utf-8")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--crops", type=int, default=4000)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--split-train", default="train", help="eğitim kümesi (deneme için val)")
    ap.add_argument("--eval-only", action="store_true")
    args = ap.parse_args()
    torch.manual_seed(0)
    if not args.eval_only:
        if args.split_train != "train":
            global samples
            orig = samples
            samples = lambda s: orig(args.split_train if s == "train" else s)
        train(args)
    evaluate_all()


if __name__ == "__main__":
    main()
