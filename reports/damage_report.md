# Building Damage Detection – Evaluation Report

Model: per-building Siamese classifier (ResNet-34), released as the average of five trainings with different seeds (`models/damage/ens5`, decision D-025, §2.5); see `docs/model_card_damage.md`.
Reference method (baseline): 20 hand-crafted change features + gradient boosting (`models/damage/baseline`).
All numbers are reproducible with the scripts named in each section.

## 1. xBD test split (`scripts/train_damage.py`)
36,292 buildings from the official xBD test split (933 image pairs). Classes: no damage / minor / major / destroyed.

| Metric | Model | Baseline |
|---|---|---|
| Pixel-level damage F1, harmonic mean (xView2 metric, ground-truth localisation) | **0.701** | 0.508 |
| Building-level macro F1 | **0.750** | 0.542 |
| Per-class F1 (pixel): no / minor / major / destroyed | 0.94 / 0.51 / 0.67 / 0.84 | 0.85 / 0.35 / 0.45 / 0.63 |
| Expected calibration error (members temperature-scaled, then averaged) | 0.052 | – |

Building-level confusion matrix (rows: truth, columns: prediction; no / minor / major / destroyed):

```
no        23720  1286   608   414
minor       831  2428   597   157
major       338   326  2356   201
destroyed   161    76   240  2553
```

Minor damage is the hardest class, as in the published xView2 results.

## 2. Turkey: agreement with Copernicus EMS (EMSR648) (`scripts/eval_ems.py`)
Imagery: Maxar Open Data, latest pre-event and earliest post-event acquisition per tile. Footprints: Microsoft Global ML Building Footprints. Reference: latest EMS grading product per area.

**Unit of comparison.** EMS `builtUpA` polygons are mostly building blocks (Islahiye median 4,558 m², median 6 buildings per polygon), so predictions are aggregated per EMS polygon (area-weighted damage probability and area-weighted majority class). In the Kahramanmaraş area EMS provides points (one per building); each point is linked to the footprint containing it (3 m tolerance). Binary level: damaged = Damaged + Destroyed.

### 2.1 Fixed decision rule from xBD (argmax of calibrated classes)

| Area | EMS units | Binary P / R / F1 | AUC | 4-class macro F1 | Baseline binary F1 / AUC / macro F1 |
|---|---|---|---|---|---|
| Islahiye | 602 | 0.82 / 0.38 / 0.51 | 0.77 | 0.39 | 0.36 / 0.72 / 0.35 |
| Antakya | 3,161 | 0.38 / 0.28 / 0.32 | 0.79 | 0.34 | 0.15 / 0.51 / 0.21 |
| Osmaniye | 1,999 | 0.12 / 0.22 / 0.16 | 0.61 | 0.29 | 0.14 / 0.50 / 0.24 |
| **Headline (3 areas)** | 5,762 | 0.30 / 0.29 / **0.29** | **0.71** | **0.33** | 0.16 / 0.50 / 0.23 |
| Kahramanmaraş (hard case, reported separately) | 1,673 | 0.35 / 0.73 / 0.48 | 0.77 | 0.34 | 0.33 / 0.50 / 0.19 |

EMS polygons without any footprint centroid inside: Islahiye 43, Antakya 528, Osmaniye 325 (excluded).

### 2.2 Decision threshold adapted to Turkey, chosen out of region
The xBD decision rule under-calls damage in Islahiye and over-calls it in Osmaniye. A single threshold on p(major) + p(destroyed) is therefore chosen to maximise binary F1 on the *other* headline areas and applied to the held-out area (Kahramanmaraş: chosen on all three). No area's own labels are used for its threshold.

| Area | Threshold | Model P / R / F1 | Baseline F1 (same procedure) |
|---|---|---|---|
| Islahiye | 0.494 | 0.85 / 0.38 / **0.52** | 0.49 |
| Antakya | 0.470 | 0.34 / 0.39 / **0.37** | 0.15 |
| Osmaniye | 0.432 | 0.12 / 0.39 / **0.18** | 0.14 |
| **Headline** | – | 0.25 / 0.39 / **0.30** | 0.16 |
| Kahramanmaraş | 0.492 | 0.32 / 0.76 / **0.45** | 0.34 |

The operational threshold fitted on all three headline areas is **0.492** (`models/damage/ens5/decision_threshold.json`); the output layer carries it as the `damaged` column.

### 2.3 Error analysis (`reports/figures/examples_*.png`)
- **Footprint–image offset.** Many false alarms are footprints that fall partly on cast shadows or neighbouring structures. Pre-event images are from late December (low sun, long shadows), and footprints are offset by several metres from both images. In xBD the masks are exact.
- **Oblique, coarse post-event imagery.** Antakya, Osmaniye and Kahramanmaraş post images are ~40° off-nadir at 0.77 m GSD; tall buildings lean and facades become visible. Osmaniye, with the most false alarms, is in this group; Islahiye (6°, 0.31 m) has the highest precision.
- **Reference labels.** Some EMS "No visible damage" polygons show visible debris in the post image; EMS grading is conservative, and block polygons mix intact and damaged buildings. Scores are agreement with EMS, not accuracy against ground truth.
- **Hard case.** In Kahramanmaraş only 42 of 554 blocks passed the co-registration check (summer pre-image, winter oblique post-image), so most blocks used the median shift. The higher score there coincides with building-level (point) labels and should not be read as better model behaviour.

### 2.4 Experiment that did not help
Retraining with footprint-offset augmentation (±16 px mask shift) and resolution degradation (post 50 %, pre 30 %) kept xBD performance (pixel harmonic F1 0.676) but lowered agreement in Turkey (headline AUC 0.65 vs 0.71; out-of-region binary F1 0.24 vs 0.30, single model with seed 72). The two augmentations were not tested separately. The model without them is kept.

### 2.5 Seed variation and the seed ensemble (`scripts/ensemble_damage.py`, decision D-025)
The selected configuration was trained five times, changing only the random seed. Turkish agreement moves much more than xBD performance:

| Model | Headline AUC (area score) | Out-of-region binary F1 | xBD building macro F1 | xBD ECE |
|---|---|---|---|---|
| Seed 72 (single model released before) | 0.707 | 0.299 | 0.733 | 0.032 |
| Seed 73 | 0.740 | 0.345 | 0.730 | 0.028 |
| Seed 74 | 0.672 | 0.273 | 0.732 | 0.028 |
| Seed 75 | 0.678 | 0.239 | 0.734 | 0.037 |
| Seed 76 | 0.696 | 0.311 | 0.737 | 0.032 |
| Mean of the five (min – max) | 0.699 (0.672 – 0.740) | 0.293 (0.239 – 0.345) | 0.733 | 0.031 |
| **Ensemble (mean of probabilities)** | **0.714** | **0.302** | **0.750** | 0.052 |

Differences of 0.03–0.05 between single models are therefore not evidence. The rule fixed before the last three trainings finished (ensemble at least as good as the previous model and the five-seed mean on both Turkish metrics, xBD no more than 0.01 lower) is met, so the ensemble is released. The Turkish gain is small; its value is that the released numbers no longer depend on one random draw. Picking the best seed (73) would have selected on the evaluation data.

Costs: averaging makes probabilities less confident (xBD ECE 0.052 vs 0.032; no recalibration of the average was done), which raises the uncertainty layer (mean cell uncertainty, e.g. Antakya 0.72 vs 0.68) and the expected number of damaged buildings per cell. Cell ranking against EMS is unchanged within ±0.01 Spearman (`reports/priority_report.md`). The spread between members is stored per building as `disagreement` but not yet used in the uncertainty layer.

### 2.6 Synthetic damage examples (`scripts/build_synthetic.py`, decision D-024)
Copy-paste synthesis outside the evaluation areas: 7,433 Gaziantep buildings graded "No visible damage" by EMS (real pre/post Maxar pairs, post ≈ 42° off-nadir); for half of them rubble cut from EMS "Destroyed" polygons in Malatya and Adıyaman (127 patches) was pasted over the footprint in the post image and the label set to destroyed (`reports/figures/synthetic_examples.png`). Three arms, two seeds each, otherwise identical training; decision rule fixed before training.

| Arm | Headline AUC | Out-of-region F1 | Kahramanmaraş AUC | xBD macro-F1 |
|---|---|---|---|---|
| R0 xBD only (seeds 72 / 73) | 0.707 / 0.740 | 0.299 / 0.345 | 0.761 / 0.797 | 0.733 / 0.730 |
| R1 + 3,684 real intact Turkish pairs | 0.718 / 0.689 | 0.309 / 0.317 | 0.766 / 0.751 | 0.736 / 0.734 |
| R2 + intact pairs + 3,462 synthetic destroyed | 0.645 / 0.644 | 0.240 / 0.225 | 0.774 / 0.775 | 0.732 / 0.729 |

Synthetic examples made agreement worse in both seeds, beyond the seed spread; the rule is not met. The predicted classes show why: the share of Antakya buildings called destroyed is 5–6 % for R0, 0.4 % for R1 and 14–20 % for R2. With only intact Turkish pairs the model learns "Turkish-looking pair → no damage"; with pasted rubble it learns to call the oblique Turkish look destroyed, because paste artefacts (the leaning intact roof left beside the rubble, soft square edges) resemble the misregistration and lean of real off-nadir pairs. The model learns the domain of the added examples, not the damage. A useful synthetic set would need damage and no-damage examples from the same Turkish scenes, and rubble placed with the post-image geometry (lean and shadows); this was not attempted after seeing the results. The model released at the time was unchanged by this experiment.

## 3. Outputs
`data/processed/damage/<area>_microsoft.geojson` (not in the repository; regenerated by `scripts/infer_turkey.py` + `scripts/finalize_damage.py`). Per building: class probabilities, predicted class, `p_damaged`, `damaged`, confidence, normalised entropy, applied co-registration shift and its reliability, and the share of valid pixels in the pre/post crop.
