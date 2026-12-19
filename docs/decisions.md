# Technical Decisions

Each entry records a decision, the alternatives considered and the rationale.

## D-001 Analysis grid: 250 m square cells
- **Alternatives:** neighbourhood (mahalle) boundaries, H3 hexagons, 250 m square grid.
- **Decision:** 250 m square grid.
- **Rationale:** Open neighbourhood boundaries for Turkey are not reliably available or consistent; a regular grid is reproducible, aligns with the 100 m population raster and keeps per-cell scores comparable.

## D-002 Validation against Copernicus EMS at two levels
- **Decision:** Model output is compared with EMS grading (a) as binary damaged / not damaged and (b) on EMS classes using the mapping destroyed→destroyed, major→damaged, minor→possibly damaged, no-damage→no visible damage.
- **Rationale:** xBD (4 classes) and EMS grading use different scales; the binary level is robust to mapping ambiguity, the class level shows where the scales diverge.

## D-003 Uncertainty kept separate from priority
- **Decision:** Priority (damage × population × access) and uncertainty (low model confidence, missing/cloudy imagery) are separate cell attributes. Ground teams are ranked by priority; drone task value = priority × uncertainty.
- **Rationale:** Folding uncertainty into priority would count it twice in the drone objective and push uncertain cells up the ground-team list.

## D-004 Python environment managed with uv, Python 3.12
- **Alternatives:** python.org installer + venv/pip, conda/mamba, uv.
- **Decision:** uv with a project-local `.venv` and Python 3.12; `uv.lock` pins exact versions.
- **Rationale:** Installs a separate Python version without admin rights or touching the system Python (3.13), resolves and installs quickly, and the lock file makes the environment reproducible in CI and Docker. Wheels for rasterio (GDAL 3.12) and geopandas are available for 3.12 on Windows, so conda is not needed.

## D-005 Population: Meta HRSL 30 m
- **Alternatives:** WorldPop 100 m, Meta HRSL 30 m.
- **Decision:** HRSL v1.5 (30 m), read as windows from the public COG.
- **Rationale:** Finer resolution than the 250 m grid needs, settlement-constrained (no population on empty land), CC BY 4.0, and windowed reads avoid downloading country-wide files. The WorldPop file server was not reachable during setup.

## D-006 EMS validation uses the latest product per AOI
- **Decision:** For each EMSR648 AOI the most recent grading product is used (MONIT02 > MONIT01 > first PRODUCT).
- **Rationale:** First products were produced within ~2 days and under-report damage (e.g. Kahramanmaraş AOI: 21 destroyed in the first product vs 286 in MONIT01). Later products are closer to ground truth.

## D-007 Study areas: Islahiye, Antakya, Osmaniye (+ Kahramanmaraş as a hard case)
- **Inputs:** Maxar pre/post coverage × EMS AOIs (`reports/region_intersection.csv`) and pre/post misregistration (`reports/shift_measurement.csv`).
- **Excluded:** Nurdağı, Kırıkhan, Pazarcık, Bahçe, Türkoğlu, Gölbaşı, Düziçi (no pre-event Maxar imagery).
- **Selected:**

| Area | Pre+post coverage | EMS buildings | EMS damaged* | First post image | Misregistration (reliable samples) |
|---|---|---|---|---|---|
| Islahiye | 100 % | 645 | 167 | T+31 h, 6° off-nadir | 4.9 m (7/7) |
| Antakya | 92 % | 3,682 | 392 | T+56 h, 40° off-nadir | 6.9 m (5/11) |
| Osmaniye | 88 % | 2,255 | 236 | T+56 h, 29° off-nadir | 9.0 m (11/11) |
| Kahramanmaraş (hard case) | 38 % | 1,784 | 662 | T+56 h, 40° off-nadir | not measurable (0/11) |

\* destroyed + damaged + possibly damaged, inside pre+post coverage.
- **Rationale:** Kahramanmaraş pairs a summer pre-image (sun elevation 65°) with a winter, 40° off-nadir post-image; image correlation is near zero, so errors could not be attributed to the model. It is kept as a separately reported hard case, not in the headline metrics.

## D-008 Co-registration before inference
- **Decision:** A per-tile translation (phase correlation with Hann window, quality-checked by normalized cross-correlation) is estimated and applied before damage inference; high off-nadir scenes (Antakya) additionally use local, per-building alignment. Training uses small random shift augmentation.
- **Rationale:** Measured pre/post offsets of 5–9 m (15–30 px at 0.31 m) are larger than many building footprints; unaligned pairs would mark intact buildings as changed.

## D-009 xBD source
- **Decision:** Hugging Face mirror `kshitijrajsharma/xview2-xbd` (parquet, CC BY-NC-SA 4.0 retained), train + test splits only.
- **Rationale:** No account required, license and attribution preserved, split structure matches the official release. Image/label counts are checked against the official release before use; xview2.org remains the fallback.

## D-010 Building footprints: Microsoft Global ML Building Footprints
- **Alternatives:** pre-event OSM snapshot, current OSM, Microsoft Global ML Building Footprints.
- **Evidence:** A dated Overpass query shows almost no pre-event OSM buildings in the study towns (Islahiye + Antakya centres: 353 buildings on 2023-02-05 vs 17,618 today); most were mapped after the event. Current OSM misses many collapsed buildings: share of EMS *Destroyed* polygons with a footprint within 10 m is 16 % (Antakya) and 37 % (Islahiye) for OSM vs 82 % and 97 % for Microsoft (`reports/footprint_coverage.csv`, `scripts/footprint_coverage.py`). Microsoft coverage of destroyed buildings is not lower than of intact ones, so its footprints are not systematically missing collapsed buildings.
- **Decision:** Microsoft footprints (ODbL) are the building layer for damage inference. Current OSM is read from the Geofabrik Turkey extract (`turkey-latest.osm.pbf`, MD5-verified) only for comparison.
- **Limitation:** Footprint dates vary and are not documented per building; footprints and imagery are offset by a few metres.

## D-011 Damage model: per-building Siamese classifier
- **Alternatives:** (A) per-building classifier on pre/post crops, (B) pixel-wise Siamese U-Net.
- **Decision:** (A). Footprints are an input of the pipeline, so localisation does not need to be learned; the task reduces to 4-class classification and the confidence comes out per building.
- **Design:** Shared ResNet-34 encoder (ImageNet weights, 4 input channels: RGB + building mask) applied to pre and post crops; feature maps and their difference are fused and classified. Crops are square, centred on the building, side = 2 × building extent, resized to 96 px, so imagery of different resolution looks alike to the model. Loss: cross-entropy with 1/√frequency class weights and 0.05 label smoothing. Augmentation on GPU: rotations/flips, independent brightness/contrast for pre and post, random ±8 px post-image shift (misregistration, D-008). Model selection on validation macro-F1; probabilities calibrated with temperature scaling on the validation split.
- **xBD instances:** The Hugging Face mirror provides masks, not polygons. Buildings are recovered as 4-connected components per damage class (≥ 20 px); touching buildings of the same class may merge. Area-weighted scores therefore equal the official pixel-level damage F1 given ground-truth localisation.
- **Split:** validation = training images with `crc32(name) % 10 == 0` (≈ 10 %, proportional per disaster); the official test split is used only for the final report.

## D-012 EMS validation unit: EMS polygon
- **Finding:** EMSR648 `builtUpA` polygons are mostly building blocks, not single buildings (Islahiye median 4,558 m², median 6 Microsoft buildings per polygon, max 195); damaged structures are usually separate, smaller polygons (median ≈ 1,000–1,500 m²).
- **Decision:** Agreement is measured per EMS polygon. Predictions of the buildings whose centroid lies in the polygon are combined by two rules, both reported: *area* (area-weighted mean damage probability; area-weighted majority class) and *max* (most severe building). The binary level uses Damaged + Destroyed as positive; a variant including Possibly damaged is reported. This refines D-002.

## D-013 Tooling added for damage detection
- **PyTorch 2.16 (CUDA 13.2)** from the official PyTorch wheel index, declared in `pyproject.toml` (`tool.uv.index`) so the lock file pins the CUDA build.
- **timm** (via segmentation_models_pytorch) for the pretrained encoder.
- **Baseline classifier:** scikit-learn `HistGradientBoostingClassifier` on 20 hand-crafted change features. Alternatives LightGBM / XGBoost add native dependencies for no expected gain at this data size.
- **OSM access:** Geofabrik extract read with GDAL's OSM driver (already present via pyogrio). Public Overpass instances were overloaded or missing history data during the work, and the ohsome API v2 requires an API key.
- **Figures:** Pillow (already installed) instead of adding matplotlib.

## D-014 Decision threshold adapted to Turkey; final model choice
- **Problem:** The argmax of the xBD-calibrated classes under-calls damage in Islahiye and over-calls it in Osmaniye.
- **Decision:** Binary decisions use a threshold on p(major) + p(destroyed) that maximises binary F1 against EMS. Its effect is measured out of region (threshold for each area chosen on the other areas): headline binary F1 0.24 → 0.30, baseline under the same procedure 0.16. The operational threshold, fitted on all three headline areas, is 0.360. Class probabilities are kept unchanged for downstream use.
- **Model choice:** A retrained variant with footprint-offset (±16 px mask shift) and resolution-degradation augmentation kept xBD performance but lowered Turkish agreement (AUC 0.71 → 0.65), so the model without these augmentations is used.
- **Rationale:** Uses no labels of an area to set that area's threshold; keeps the trained model and calibration untouched.
