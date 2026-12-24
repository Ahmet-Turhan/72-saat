# Model Card – Building Damage Classifier

## Overview
- **Task:** Classify each building into no damage / minor / major / destroyed (xBD scale) from a pre-event and a post-event satellite image, with a calibrated confidence.
- **Architecture:** Siamese ResNet-34 (ImageNet weights, timm). Input per image: RGB + building mask (4 channels), 96 × 96 crop, side = 2 × building extent. Encoder features of both images and their difference are fused (1 × 1 conv) and classified.
- **Ensemble:** five trainings of the same configuration with seeds 72–76; their temperature-scaled class probabilities are averaged and the average is recalibrated with one temperature (T = 0.909, xBD validation; decisions D-025, D-026). The spread of p(major)+p(destroyed) between members is kept per building as `disagreement`.
- **Output:** 4 class probabilities, `p_damaged = p(major) + p(destroyed)`, binary decision at threshold 0.489 (fitted on Turkish EMS data, see report §2.2), confidence and normalised entropy.
- **Weights:** `models/damage/{resnet34,r0_s73,r0_s74,r0_s75,r0_s76}/best.pt` (best validation epoch of 20 each). Licence CC BY-NC-SA 4.0 (inherits xBD terms).

## Training data
xBD (xView2) train split via the Hugging Face mirror `kshitijrajsharma/xview2-xbd` (SHA-256 verified, 2,799 image pairs). Building instances are derived from damage masks (4-connected components per class, ≥ 20 px): 98,611 training and 10,893 validation buildings (validation = ~10 % of images, fixed hash). xBD contains no Turkish imagery and few earthquake scenes.

Training: AdamW, one-cycle LR 3e-4, batch 256, bf16, 20 epochs (~22 min per member on an RTX 4070 Laptop GPU). Loss: cross-entropy with 1/√frequency class weights and 0.05 label smoothing. Augmentation: rotations/flips, independent brightness/contrast for pre and post, ±8 px post-image shift.

## Evaluation (details: `reports/damage_report.md`)
| Data | Metric | Model | Baseline |
|---|---|---|---|
| xBD test (36,292 buildings) | pixel damage F1 (harmonic) | 0.701 | 0.508 |
| xBD test | building macro F1 | 0.750 | 0.542 |
| xBD test | ECE | 0.029 | – |
| Turkey, 3 areas vs EMS | AUC (damaged vs not) | 0.71 | 0.50 |
| Turkey, 3 areas vs EMS | binary F1, out-of-region threshold | 0.30 | 0.16 |

## Intended use
Ranking and first-pass screening of buildings for verification (e.g. drone reconnaissance) in the first days after an earthquake, inside a decision-support prototype. Not a substitute for field assessment or official damage grading.

## Limitations
- **Domain gap.** Trained on xBD (mostly US hurricanes, floods, fires); agreement with EMS in Turkey is modest (binary F1 0.16–0.52 depending on area). Recall of damaged blocks is low with the xBD decision rule; the Turkey-adapted threshold trades precision for recall.
- **Imagery.** Oblique (~40°) and coarser (0.77 m) post-event images reduce performance (Osmaniye). Pre-event images from winter have long shadows.
- **Footprints.** Microsoft footprints have undocumented capture dates and are offset by a few metres from the imagery; footprints falling on shadows cause false alarms.
- **Co-registration.** Per-200 m-block translation only (median offsets 5.0 m Islahiye, 8.3 m Osmaniye, 8.5 m Antakya, 9.7 m Kahramanmaraş); building lean in oblique images is not corrected. In Kahramanmaraş most blocks fall back to the median shift.
- **Reference labels.** EMS grading is conservative and mostly block-level; reported Turkish scores measure agreement with EMS, not with ground truth.
- **xBD instances.** Touching buildings of the same class merge into one instance; minor damage remains the weakest class (F1 0.51).
- **ShakeMap** (used elsewhere in the system) is the current revision, not the real-time version available on the day.
- **Calibration** was fitted on xBD validation data (per member, then once for the average); probabilities are not calibrated for Turkey. Prediction entropy still separates disagreements with EMS from agreements fairly well (AUC 0.75, report §2.7).
- **Seed sensitivity.** Single members differ in Turkish agreement by up to 0.07 AUC and 0.11 F1 (report §2.5); the ensemble removes the dependence on one draw but improves on the previous single model only slightly (AUC 0.714 vs 0.707, F1 0.302 vs 0.299).
- **Adding Turkish examples did not help.** Real intact Turkish pairs, alone or with synthetic rubble, shifted predictions towards the label of the added data instead of improving agreement (D-024).

## Attribution
xBD: Gupta et al. 2019, CC BY-NC-SA 4.0. Imagery: Maxar Open Data Program, CC BY-NC 4.0. Reference labels: © European Union, Copernicus Emergency Management Service (EMSR648). Footprints: Microsoft Global ML Building Footprints, ODbL.
