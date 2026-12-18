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
