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

## D-015 Cell priority score
- **Form:** Weighted geometric mean of components normalised to 0..1 (each divided by its 99th percentile within the area and clipped). A cell with no damage or no population scores 0. Weights are in `configs/priority.toml` (post imagery: damage 1, population 1, access 0.5; before imagery: shaking 1, population 1, building density 1, access 0.5).
- **Alternative:** Weighted sum. It lets a large population compensate for zero damage, which contradicts the purpose of the score.
- **Access direction:** Reachable cells rank higher (access = exp(−distance to the road network / 150 m)). Ground teams can act only where they can reach. Access never reaches zero, so isolated cells fall back in the list but stay in it, and they keep a high drone task value through uncertainty.
- **Road network:** Drivable OSM roads (Geofabrik extract), noded, reduced to the largest connected component; segments that lie ≥ 50 % within 10 m of an EMS Damaged/Destroyed road are removed (Islahiye 135, Antakya 205, Osmaniye 4, Kahramanmaraş 227 segments).
- **Before imagery:** shaking = max MMI of the two 6 February ShakeMaps at the cell centre, scaled linearly from MMI 5 (0) to 9 (1); building density = Microsoft footprint area. The damage layer replaces it at the acquisition time of the first post-event image of the area.
- **Explanation:** Each cell carries its normalised components and their percentile among active cells; the component with the highest percentile is reported as the main driver.
- **Uncertainty (D-003):** U = 1 − Π(1 − w·u) over building-area-weighted normalised prediction entropy (w 1), share of buildings without usable imagery (w 1) and share in blocks with unreliable co-registration (w 0.5). Buildings without imagery take the area's mean damage probability. Drone task value = priority × uncertainty.

## D-016 Damage component: expected damaged footprint area
- **Alternatives:** expected number of damaged buildings Σp, expected damaged footprint area Σ(p × area), thresholded count.
- **Check:** Per-cell Spearman correlation and share of EMS damaged structures captured by the top 10 % cells. Σ(p × area) captures 0.57 / 0.46 / 0.26 / 0.49 (Antakya / Islahiye / Osmaniye / Kahramanmaraş) against 0.30 / 0.42 / 0.19 / 0.13 for Σp and 0.35 / 0.44 / 0.19 / 0.21 for building area alone (random: 0.10).
- **Decision:** Σ(p × area). Large damaged buildings hold more occupants; the building count is dominated by small structures. The EMS comparison is a consistency check, because EMS is also the reference used to set the damage threshold.

## D-017 Generic vehicle and task model
- **Decision:** Vehicle types and task types are separate config tables (`configs/resources.toml`). A vehicle type has a movement kind (`air`: straight line; `road`: road network), speed, endurance with a usable share, swap/refill time and the tasks it can perform. A task type defines its duration at a cell (`scan`: lawnmower pattern from swath and speed; `verify`: fixed orbit time; `search`: base time + time per expected damaged building, capped). v1 uses a reconnaissance drone (scan, verify) and a ground team (search). A new type such as a water-carrying aircraft adds a table and its task duration rule.
- **Drone parameters:** endurance 41 min and maximum speed 23 m/s are the published DJI Matrice 30T specification (dji.com, Matrice 30 support page). Cruise 15 m/s, 75 % of endurance usable for planning, 5 min battery hot-swap, 100 m swath, 8 m/s scan speed and 3 min verification orbit are assumptions. Execution allows 90 % of the (perturbed) endurance; the gap to the planning share is the safety margin.
- **Ground teams:** road speeds per OSM class (60–15 km/h) × 0.7 debris factor, 1 m/s walking from the road to the cell centre; search time 60 min + 10 min per expected damaged building, at most 8 h. All assumptions; travel is shortest time on the OSM network after removing EMS damaged roads.

## D-018 Drone planning: battery-limited prize-collecting routing
- **Method:** OR-Tools vehicle routing. A vehicle is one sortie from a launch point back to the same point; the time dimension (flight + task time) is capped by the usable endurance, so no sortie exceeds the battery. Each cell is optional with a drop penalty proportional to its value, so the solver serves valuable cells first when sorties are short. Cells are planned in batches of 250 by value (dropped cells move to the next batch); sorties fly batch by batch, and inside a batch by value per minute. Guided local search stopped after 300 solutions (≈ 5 s per batch of 250 cells; 60 s safety cap). A solution limit instead of a time limit makes plans reproducible: with a time limit the result depends on machine speed and changed between identical runs; 1,000 solutions take ≈ 20× longer for < 1 % shorter total flight time.
- **Values:** before the damage layer, the pre-imagery priority (uncertainty is maximal everywhere); after it, priority × uncertainty for unobserved cells plus a verification orbit for the 30 highest-priority cells. The post plan is computed at the damage layer time from the cells observed in the nominal (unperturbed) run, which is the information a coordinator would have.
- **Launch points:** weighted k-means on cell centres (weight: pre-imagery priority), snapped to the nearest road node (assumed open space). Teams start from the same points.
- **Execution:** a sortie that would exceed the perturbed endurance is cut short and its remaining cells go to the front of the queue; already observed cells are skipped.
- **Alternatives:** a single VRP with recharging stops (multi-trip) is not native in OR-Tools and scales poorly; greedy nearest-neighbour routing gives no battery-aware selection.

## D-019 Ground team assignment and comparison baseline
- **Optimised:** when teams become free, OR-Tools linear assignment matches free teams to unclaimed cells, maximising value / (travel + search time); value is the current priority (pre-imagery or post-damage layer), × 1.5 if a drone has already observed the cell. A cell is assigned to at most one team.
- **Baseline:** drones scan cells row by row from their launch point (grid scan, packed into battery-feasible sorties, no priority); teams go to the nearest unclaimed cell by road.
- **Perturbations:** per sortie ground speed N(1, 0.10) (wind) and endurance N(1, 0.08); 2 % failure probability per sortie at a random cell with 4 h repair; lognormal travel (σ 0.25) and search time (σ 0.30). Both methods use the same random seeds per replication (paired comparison), 50 replications.
- **Metrics:** mean time to first observation (drone or team) weighted by priority × uncertainty of the damage layer, and the share of that weight observed by T+6/12/24 h; mean time to team arrival weighted by priority and the share reached by T+24/48/72 h. Unvisited cells count as T+72.

## D-020 Area-independent configuration
- **Context:** Later versions add other areas and hazards in Turkey: wildfire areas in Muğla (real events, validated against Sentinel-2 burned area products) and a scenario / exercise mode for Fethiye (earthquake and wildfire, no damage labels, shown as "scenario" without validation claims). Fethiye lies in UTM zone 35, outside the HRSL tile and the EMS activation used so far.
- **Decision:** Everything that depends on the area is read from configuration. `configs/regions.toml` defines events (hazard type, origin time, shaking sources) and areas (event, role: headline / hard case / scenario, boundary from an EMS AOI, a vector file or a bounding box, metric CRS – by default the UTM zone of the area centroid –, optional EMS AOI for damaged roads and validation, optional imagery selection). The population tile is derived from the area location; the OSM extract, grid size, fleets and launch points (k-means or explicit coordinates) come from `configs/priority.toml` and `configs/resources.toml`. Adding an area of an already supported hazard and data situation is a configuration change.
- **Scope:** The hazard type is a configuration field; only earthquakes are implemented. Wildfire logic and scenario damage (areas without post-event imagery fail with an explicit error) are written when those modules are built, not in advance, to avoid designing abstractions without their data.
- **Check:** After the change, all priority layers and simulation results of the four areas were regenerated and compared with the previous outputs.

## D-021 Decision panel
- **Stack:** FastAPI serves precomputed JSON (`scripts/export_panel.py` → `data/panel/`) and the built interface; React + Vite in the browser, MapLibre GL for the basemap and deck.gl (`MapboxOverlay`) for data layers (cells, building footprints, drone trips, team legs). No inference or planning runs in the request path, so the demo needs no GPU and starts quickly. Coordinates are stored as integer offsets (1e-6°) from an area origin and buildings are simplified by 0.4 m; the largest area (Antakya, ~100 k footprints) transfers as 1.4 MB gzip.
- **Basemap:** OpenFreeMap's dark vector style: free, no key or account, OSM-based. The service has no availability guarantee; the data layers work without it (the map stays usable over an empty background). A self-hosted tile set can replace the style URL.
- **Time:** Every panel state is a function of one time value T (hours since the main shock). Before the post-event image capture time the damage layer is hidden: buildings are shown as locations only and the priority uses the pre-imagery estimate; after it, building damage and the post-imagery priority appear. The switch is marked on the timeline.
- **Colour:** Building damage uses a single-hue ordinal ramp (dark grey → light pink, OKLCH lightness 0.42 / 0.55 / 0.70 / 0.90) checked with a colour-vision-deficiency simulation (minimum adjacent ΔE 8.6 under simulated deficiency). Cell magnitudes (priority, uncertainty, drone task value, MMI) share one neutral light-on-dark ramp. Amber marks ground teams and selection, blue marks drones; the simulation strip plot separates the two methods by ink weight and direct labels, not colour.
- **Roles:** The coordinator view shows the priority list with score drivers, cell detail, fleet status and the simulation comparison. The field view (team leader / drone operator) shows one unit's current and upcoming tasks with touch-sized controls and highlights its cells on the map; below 60 rem width the layout becomes a single column for tablets and phones.
- **State:** Area, view, language, time, layer, plan and selected cell are kept in the URL so a view can be shared or reloaded.


## D-022 Wildfire module: Muğla 2021 fires
- **Events and areas:** The four largest fires of the 2021 Muğla season, by EFFIS id: Marmaris (51942, 11.5 k ha), Köyceğiz (52429, 10.4 k ha), Bodrum–Milas (51941, 16.2 k ha) and Milas north (51935, 15.3 k ha). Each area is the bounding box of the EFFIS perimeter plus 3 km, in UTM zone 35N, on the same 250 m grid as the earthquake module (`saat72.grid`). Events carry a start and end time from EFFIS; EFFIS does not state a time zone for `FIREDATE`, so it is taken as UTC.
- **Reference:** Copernicus EMS has no rapid-mapping activation for these fires (the only Turkish activation in the range checked is the 2023 earthquake). The reference is the EFFIS burnt-area perimeter, which is derived from MODIS (≈ 250 m), so pixel-level agreement is also reported outside a ±250 m band around the perimeter.
- **Burned area:** Sentinel-2 L2A (Earth Search collection `sentinel-2-c1-l2a`, reflectance = DN × 0.0001 − 0.1) from the latest pre-fire and first post-fire acquisition with ≤ 2 % bad scene-classification pixels over the area. dNBR = NBR(pre) − NBR(post) with NBR from B8A and B12. The threshold for each fire is the one with the best F1 on the other three fires (no tuning on the evaluated fire); it came out at 0.07–0.08. Against EFFIS: F1 0.94 / 0.90 / 0.94 / 0.90 (IoU 0.82–0.89; 0.93–0.97 outside the edge band); estimated area −5 % to +4 % of the EFFIS area. The reference window includes every EFFIS fire that started between the two acquisitions, not only the named one.
- **Trained segmentation model:** U-Net with a ResNet-34 encoder (ImageNet weights), 12 Sentinel-2 bands of the post-fire image only, trained on the CEMS Wildfire dataset (281 European images with EMS delineation masks; cloud-masked pixels excluded from the loss; masked BCE + Dice; 30 epochs of 4,000 random 256 px crops). Epoch and threshold were selected on the CEMS validation split (epoch 24, threshold 0.40, F1 0.925); CEMS test split F1 0.920 (99 images). The Muğla fires were not used for any choice. On the same valid pixels as dNBR, against EFFIS: Marmaris 0.952 (dNBR 0.943), Köyceğiz 0.919 (0.903), Bodrum–Milas 0.956 (0.936), Milas north 0.905 (0.897); pooled 0.934 vs 0.920; outside the ±250 m edge band 0.94–0.98 vs 0.93–0.97. The model is better in all four fires, by 0.8–2.0 F1 points, mainly through higher precision. dNBR remains the source of the panel layers: the gain is small next to the coarseness of the MODIS-based reference, dNBR is transparent and needs no GPU. The model's practical advantage is that it needs no cloud-free pre-fire image. Script: `scripts/train_burned.py`; output `reports/fire_model.json`, `data/processed/fire/<area>_burnprob.tif`.
- **Fire progression:** NASA FIRMS archive detections (VIIRS S-NPP 375 m, MODIS 1 km; low-confidence detections dropped), each treated as a disc of half the pixel size (190 m / 500 m). A cell's arrival time is its first touching detection. Against the final EFFIS perimeter (cell burnt if ≥ 50 % inside): recall 0.90–0.96, precision 0.64–0.77 (F1 0.77–0.84); the disc footprint overstates the edge. Detections exist only at satellite overpasses (≈ 15–30 per fire), so arrival times are late by up to several hours.
- **Priority:** At every 6 h decision time only the detections seen so far are used. Threat = exp(−d / 2 km), d = distance to the nearest detection of the last 12 h; burnt cells drop out. Exposure = mean of normalised population (Meta HRSL) and building footprint area (Microsoft); access = exp(−d_road / 150 m) as in the earthquake module. Priority = weighted geometric mean (exposure 1, threat 1.5, access 0.5). Uncertainty is the time since the last observation (÷ 12 h, ≤ 1). Validation against the observed spread over the next 24 h: threat AUC 0.93 / 0.97 / 0.95 / 0.86 vs 0.91 / 0.93 / 0.88 / 0.80 for distance to all detections so far. The top 20 cells by priority hold 7–27 % of the population the fire reached in the next 24 h, against ≈ 0 % for a population-only ranking and 1–8 % for threat only (threat only is slightly ahead for Köyceğiz: 7.7 % vs 6.8 %).
- **Aircraft:** Generic aircraft types in `configs/fire.toml`: amphibious scooper (CL-415 class: 6,137 L tank and 333 km/h cruise from the manufacturer's data; 2 min refill circuit including the ≈ 12 s scoop, assumption) and bucket helicopter (H215 class: up to 4,000 L per drop per Airbus; 200 km/h with bucket and 1.5 min fill are assumptions). The fleet (2 scoopers, 4 helicopters) is illustrative. Water sources come from OSM: coastline sampled every 500 m and water bodies ≥ 1 ha (helicopters) or ≥ 2 km² (scoopers). An aircraft works a target cell in cycles target → nearest usable water → target; litres per hour = capacity / cycle time. Drops only in daylight (03:30–16:30 UTC). Targets are unburnt cells within 1 km of the active front; allocation is greedy on value × (1 − exp(−L / 20,000 L/h)), which spreads aircraft once a target is saturated.
- **Aircraft comparison:** Priority values against threat-only values with the same aircraft model. Primary metric (defined before the run): share of water dropped on cells that the fire reached in the next 24 h and that contain people or buildings. Priority is better for Köyceğiz (0.24 vs 0.08) and Bodrum–Milas (0.19 vs 0.05) and worse for Marmaris (0.12 vs 0.15) and Milas north (0.00 vs 0.04). A second metric added after seeing these results weights the same share by the cell's exposure; priority is ahead for Marmaris, Köyceğiz and Bodrum–Milas and behind for Milas north (absolute values are small). Fire behaviour and the effect of drops are not modelled, so the comparison measures targeting only; cells that were in fact protected count against both methods equally.
- **Limitations:** EFFIS and FIRMS are coarse; FIRMS states its data are not intended for tactical decisions. Roads and building footprints are current, not 2021. Road closures by fire, wind and terrain are not used.
- **Population tile fix:** HRSL v1.5 tiles are 10° wide and the latest patch version differs per tile; the tile is now chosen on a 10° grid (the earthquake areas at 36° E are unaffected), and the Muğla areas pin version 1.5.2.

## D-023 Scenario (drill) mode: Fethiye earthquake and Ölüdeniz wildfire
- **Purpose and labelling:** Scenario areas have `role = "scenario"`. They have no post-event imagery and no reference data, so no validation is claimed; the panel shows a "drill scenario" notice and hides validation tables.
- **Earthquake scenario (Fethiye):** The 24–25 April 1957 Fethiye sequence (M7.1 and M7.3) on today's buildings, population and roads. Shaking: USGS ShakeMap Atlas grids `iscgem886445` and `iscgem886448` (cell value = maximum of the two), which are model estimates from the ISC-GEM location and magnitude, not observed intensities. Inside the area they give MMI 5.9–6.7 at built-up cells, so shaking varies little and priority is driven mostly by population, building footprint and access. Area: bounding box 28.92–29.20° E, 36.53–36.77° N (Fethiye centre, Çalış, Göcek, Kayaköy, Ölüdeniz, Hisarönü–Ovacık); 53,791 Microsoft building footprints, HRSL population ≈ 86.5 k, 2,123 cells with buildings.
- **No damage estimate from fragility curves:** The building stock (masonry / reinforced concrete shares, construction year) is not available as open data for the area, so fragility-based damage would rest on guesses. The scenario keeps the pre-imagery estimate (shaking × population × buildings × access) for the whole 72 h. Uncertainty is 1 everywhere (no imagery), so the drone value equals priority and drones fly reconnaissance only.
- **Planning:** Three launch points by weighted k-means, as in the other areas, snapped to the road network; 3 drones, 5 teams; the fleet table may override planner settings per area (`drone_planner`). Hand-placed points along the coastal strip (Fethiye centre, Hisarönü, Göcek) were tried first: the priority-weighted mean distance from a cell to its nearest launch point was 5.0 km against 3.6 km with k-means, so a larger share of each battery went on transit. Three of the 12 routing batches reach the 180 s solver cap (two of 17 with the hand-placed points), so the drone plan of this area misses the under-a-minute target and is not guaranteed to be reproducible. What was tried: 125-cell batches (more batches at the cap), one sub-problem per launch point (still 120–140 s per batch) and fewer vehicles per batch (every batch at the cap and more cells dropped). Solve time varies strongly between batches of the same size, so the cause lies in how quickly guided local search reaches the solution limit on these instances; it is left open. Simulation (same perturbations as the earthquake areas): the optimised plan reaches priority × uncertainty weighted cells 10.2 h earlier than grid scanning on average (5–95 %: 6.5–13.3 h; 23.5 h against 33.7 h) and teams 4.6 h earlier (4.3–4.9 h), better in every replication. With 5 teams for 2,123 cells, teams reach only about 10 % of the priority weight within 24 h.
- **Wildfire scenario (Ölüdeniz):** A synthetic fire on the forested slope between Kayaköy and Hisarönü (29.105° E, 36.565° N), wind blowing towards the north-east (afternoon sea breeze), on 15 × 16 km around Ölüdeniz and southern Fethiye. Date illustrative (only the time of day matters for aircraft daylight).
- **Spread model:** Arrival time by shortest path on a 50 m grid with 16-neighbour moves (moves cannot jump a non-burnable pixel). Local rate R(θ) = R_head (1 − e) / (1 − e cos θ), e = √(1 − 1/LB²). Burnable land from ESA WorldCover 2021 (tree, shrub, grass = 1; cropland and wetland = 0.5; other classes do not burn). No slope, moisture, day/night cycle, spotting or suppression.
- **Calibration on the 2021 Muğla fires:** Ignition = centre of the FIRMS detections in the first 6 h; observed arrival = FIRMS first arrival in cells inside the EFFIS perimeter. LB ∈ {1, 1.5, 2, 3} and wind direction (22.5° steps) searched, R_head minimises the median absolute error. Results: Marmaris R 1.06 km/h, LB 2, wind towards 202.5°, error 5.1 h (isotropic 6.7 h); Köyceğiz 0.07 km/h, isotropic best, error 13.0 h (the fire burned in several runs over 14 days and a constant rate does not fit it); Bodrum–Milas 1.43 km/h, LB 1.5, error 9.3 h (isotropic 9.9 h); Milas north 0.44 km/h, LB 1.5, error 5.7 h (isotropic 5.9 h). The scenario uses the median R_head 0.75 km/h and LB 1.5. Rates differ twentyfold between fires, and FIRMS arrival times lag the real front by up to one satellite revisit, so the calibrated rate is a rough order of magnitude.
- **Scenario fire result:** 1,249 ha after 6 h, 4,754 ha after 12 h, 11,205 ha after 24 h, 17,981 ha after 72 h. Without suppression nearly all burnable land of the area is reached by 72 h; the run is an upper bound, useful for the first day of a drill.
- **Observations in the scenario:** every cell produces one observation at the moment the fire reaches it (complete observation from the field is assumed). The same priority and aircraft code as for the real fires runs on them. The aircraft comparison inside the scenario (priority-based tasking put 93 % of water on threatened inhabited cells, threat-only 32 %) is a property of the synthetic fire, not evidence about real fires.

## D-024 Synthetic damage examples: does copy-paste rubble help in Türkiye?
- **Question:** Does adding synthetic "destroyed" examples to the xBD training set raise agreement with EMS in the Turkish evaluation areas?
- **Synthetic data:** Real rubble pasted onto intact buildings (copy-paste augmentation). Base: Microsoft footprints inside EMS "No visible damage" polygons in Gaziantep (AOI01), cut with the same block alignment and crop code as inference; their pre and post images are real Maxar pairs (post ≈ 42° off-nadir, like Antakya and Osmaniye). Rubble: post-event image inside EMS "Destroyed" polygons in Malatya (AOI05) and Adıyaman (AOI02). For half of the intact buildings a rubble window is pasted over the footprint and a small debris margin in the post image (soft edge, colour pulled half-way to the scene), and the label becomes destroyed; the other half stay as real no-damage pairs. No evaluation AOI is used as a source (the script refuses one). Settings: `configs/synthetic.toml`.
- **Arms (same training settings, two seeds each):** R0 xBD only; R1 xBD + the real intact Turkish pairs; R2 xBD + intact pairs + synthetic destroyed. R1 separates the effect of the Turkish imagery from that of the pasted rubble.
- **Decision rule, fixed before training:** primary metrics are the headline EMS area-score AUC and the headline binary F1 with out-of-region thresholds (D-014). R2 counts as an improvement only if its seed mean beats both R0 and R1 on both primary metrics by more than the seed-to-seed difference of R0, and xBD test macro-F1 does not drop by more than 0.01. Kahramanmaraş is reported separately.
- **Data actually used:** 7,433 intact Gaziantep crops (EMS grades this AOI building by building, as points; a footprint counts as intact when every EMS point within 3 m of it is "No visible damage"); 127 rubble patches (118 Malatya, 9 Adıyaman; one Adıyaman tile could not be downloaded and was left out). 3,684 crops stay intact and 3,462 become synthetic destroyed; 287 large buildings had no rubble patch large enough and were skipped. Rubble patches may be enlarged up to 2.5× so that synthetic examples are not limited to small buildings (median size intact 58 px, synthetic 56 px).
- **Result:** Not an improvement. Seed means: headline AUC R0 0.724, R1 0.704, R2 0.644; out-of-region F1 R0 0.322, R1 0.313, R2 0.232; xBD macro-F1 0.731 / 0.735 / 0.731. R0 alone varies by 0.033 AUC and 0.046 F1 between seeds. Predicted "destroyed" share in Antakya: R0 5–6 %, R1 0.4 %, R2 14–20 %, so the added examples teach the look of the Turkish imagery rather than damage. The released model stays as it is; numbers and the mechanism are in `reports/damage_report.md` §2.5–2.6. A further attempt would need damaged and intact examples from the same Turkish scenes and rubble placed with the post-image geometry.


## D-025 Seed ensemble for the damage model
- **Why:** Turkish agreement of the damage model moves by about 0.03 AUC between identical trainings (D-024), so the released numbers depend on one random draw.
- **What:** Five trainings of the released configuration with seeds 72–76; the ensemble averages their calibrated class probabilities. The spread of p(major)+p(destroyed) between members is kept per building as `disagreement`.
- **Rule, fixed before the three new trainings finished:** report the five single models (mean, min, max) next to the ensemble. The ensemble replaces the single model in the pipeline only if, on both primary metrics (headline area-score AUC and out-of-region binary F1, D-014), it is at least as good as the released model and at least as good as the five-seed mean, and its xBD test macro-F1 is no more than 0.01 lower. Otherwise the released model stays and the seed spread is reported.
- **Result:** Seed 76 alone: AUC 0.696, F1 0.311. Five-seed mean AUC 0.699 (0.672–0.740), F1 0.293 (0.239–0.345), xBD macro-F1 0.733. Ensemble: AUC 0.714, F1 0.302, xBD macro-F1 0.750, so the rule is met and the ensemble is the released damage layer (operational threshold refitted to 0.492 on p(major)+p(destroyed)). The Turkish gain over the previous model is small (+0.007 AUC, +0.003 F1); the main gain is that the numbers no longer rest on one seed. Averaging lowers confidence (xBD ECE 0.052 vs 0.031 for single members), which raises cell uncertainty by 0.01–0.05; the average was not recalibrated. Cell ranking against EMS changes by at most 0.01 Spearman, and the simulation comparison stays within its 5–95 % ranges. Numbers: `reports/damage_report.md` §2.5.

## D-026 Ensemble calibration and member disagreement in the uncertainty layer
- **Why:** The averaged probabilities of the seed ensemble are under-confident (xBD test ECE 0.052 against 0.031 for single members, D-025), which inflates the model part of cell uncertainty. The spread between members (`disagreement`) is a second, independent sign of model doubt that the uncertainty layer does not use yet.
- **Calibration:** one temperature on the log of the averaged member probabilities, fitted by minimum negative log-likelihood on the xBD validation split (the split each member used for its own temperature). It keeps the predicted class of every building. **Rule, fixed before fitting:** adopted if xBD test ECE is lower than without it and neither Turkish primary metric (headline area-score AUC, out-of-region binary F1) drops by more than 0.01.
- **Disagreement:** candidate model uncertainty per building = 1 − (1 − entropy)(1 − disagreement / 0.5), where 0.5 is the largest possible standard deviation of a probability. **Test, fixed before computing it:** on EMS polygons of the three headline areas, a polygon counts as a model error when the operational binary decision (area-weighted score against the threshold) differs from EMS. The candidate replaces entropy in the uncertainty layer only if its area-weighted value separates errors from non-errors better than area-weighted entropy alone: pooled AUC at least 0.01 higher and not lower in more than one of the three areas. Otherwise `disagreement` stays in the building layer as information only.
- **Result:** Ensemble temperature T = 0.909 (validation ECE 0.028 → 0.016); xBD test ECE 0.052 → 0.029, macro-F1 unchanged at 0.750; headline AUC 0.714, out-of-region F1 0.302, so the calibration is adopted (operational threshold 0.489). Error-separation AUC, pooled over the headline areas: entropy 0.745, disagreement 0.670, combined 0.744 (Islahiye 0.643 / 0.652, Antakya 0.767 / 0.763, Osmaniye 0.738 / 0.739 for entropy / combined). The combined signal is not better, so the uncertainty layer keeps entropy alone; `disagreement` stays in the building layer for inspection. Numbers: `reports/damage_report.md` §2.5 and §2.7.

## D-027 PDF report of the coordinator view
- **What:** `GET /api/areas/{name}/report.pdf?t=…&lang=…` returns an A4 summary of one earthquake area at time T; the panel's button passes the timeline position and language. It reads the exported panel data only, so no new data package is needed.
- **Time rule:** the report follows the panel. Before the damage layer arrives it ranks cells by the pre-imagery estimate and shows neither damage numbers nor image-based uncertainty; from that hour on it uses the damage layer. Scenario areas never show damage and carry a drill label. The optimised plan is reported; the simple method appears only in the simulation comparison.
- **Library: fpdf2** (LGPL-3.0, pure Python plus fontTools and Pillow). It embeds subsets of a Unicode font, which Turkish letters need, draws tables and vector shapes, and needs no system package in the Docker image. ReportLab (BSD) offers the same and is the fallback. WeasyPrint needs Pango, on Windows through MSYS2. Printing from the browser needs no package but the result depends on the browser and its print settings.
- **Map:** cells are drawn as vectors without a basemap, so the report needs no network access and stays sharp in print. The damage ramp is inverted for paper: darker means heavier damage.
- **Names and time:** areas have a display name in `configs/regions.toml` (`label`, `label_tr`), separate from the technical name in files and URLs. The report prints Türkiye time and UTC.
- **Duplicate logic:** cell and unit status at time T exists in TypeScript (panel) and Python (report). A test compares the first observation and arrival times used by the report with the values the planner exported per cell.
- **Wildfire areas:** a separate layout (`report_fire.py`) on the same drawing code. It uses the last published 6-hour decision, counts only cells and hotspots reached by T, and lists aircraft tasks only in daylight. The final EFFIS perimeter is post-event knowledge, so the map shows it only at the last decision; the panel follows the same rule for the perimeter, the burnt shares and the time a cell was reached. Validation is labelled as computed after the event, and the report says so when the priority plan does worse than the threat-only method (Marmaris, Milas north).

## D-028 Hourly spread model: held-out test and what the screen may show
- **Question:** may the pilot screen show when a fire reaches a settlement? Rule fixed before the run: an hour range only if the model beats the previous model on held-out fires and at least 80% of observed arrivals fall inside the range; otherwise only the order; if the order fails too, only wind direction and distance.
- **Model:** `arrival_time_hourly` extends the elliptical spread with hourly wind direction and speed (Open-Meteo archive, `ecmwf_ifs`) and slope (Copernicus DEM). Speed, wind coefficient and slope on/off are fitted on three of the four 2021 fires and tested on the fourth (`scripts/spread_trial.py`, `reports/spread_trial.json`). Decision times every 12 h, 24 h ahead, 250 m cells, FIRMS arrival times.

| Held-out fire | Error, old → hourly (h) | Range coverage (target 0.80) | Order (Spearman), hourly vs plain distance | Burnt/unburnt AUC, hourly vs plain distance |
|---|---|---|---|---|
| Marmaris | 5.60 → 5.49 | 0.63 | 0.16 vs 0.20 | 0.85 vs 0.87 |
| Köyceğiz | 5.14 → 4.92 | 0.76 | 0.41 vs 0.42 | 0.85 vs 0.87 |
| Bodrum–Milas | 4.32 → 4.28 | 0.77 | 0.29 vs 0.31 | 0.85 vs 0.84 |
| Milas north | 4.66 → 4.67 | 0.87 | 0.26 vs 0.27 | 0.65 vs 0.52 |

- **Decision:** no hours and no order on the screen, only wind direction and distance (`TIME_MODE = "distance"` in `web/src/pilot/data.ts`). Coverage reaches 0.80 on one fire of four, and ordering by plain distance is at least as good on all four. The gain over the old model is small and absent for Milas north.
- **Limits of the test:** satellite passes are hours apart, so observed arrival times are themselves uncertain; suppression, spotting and fuel moisture are not modelled; archive wind is better than a forecast would be, so live use would do worse. The order measure first cut predictions at 24 h, which produced ties; it was changed to a 96 h horizon (last 24 h of wind repeated). The conclusion is the same with both versions.

## D-029 Pilot screen for the municipal desk
- **Two layouts of the same content:** A (map with a side column) and B (status strip and tasks above the map), `?duzen=a|b`. Same example fire near Kayaköy; clicks elsewhere are refused because there is no live calculation yet.
- **Not a forecast:** the shaded sector is wind direction ±45° up to 5 km with 1, 3 and 5 km rings. It is geometry and is labelled as such.
- **Suggested tasks** stay within what a municipality can do. Evacuation is decided by the district governor and firefighting is led by the forestry administration (wildfire regulation of 5 September 2026).
- **Information type** (estimate, entered by hand, example) has its own symbol and underline, not only a colour. Drill mode has a striped frame, a real event a solid red bar.
- **Missing data is listed, not filled in:** hydrants, fire stations, assembly points, summer population, neighbourhood boundaries.
- **Map:** OpenFreeMap vector tiles with an own light and dark style, ESA WorldCover land cover as a class image coloured in the browser, terrain shading, optional Sentinel-2 mosaic. The earlier panel is unchanged and moves to `/dogrulama`; old `?area=` links still work.

## D-030 Pilot: one layout, all of Muğla, stored records
- **Layout:** map with a side column (layout A of D-029); the approve button stays visible at the bottom of the column. Layout B left less than half of the screen to the map and is removed.
- **No example fire any more:** wind sector and distance rings need no spread calculation, so an incident can be opened anywhere in the province. Wind is entered by hand and may be unknown; then no direction is shown and the first task is to find it out. Points outside the province or on water are refused, and a click made from far out only zooms in.
- **Map data:** 13 districts, 1,014 settlements, 55 neighbourhood boundaries. WorldCover is served as class tiles (zoom 8–12, 515 files, 2.6 MB) and coloured in the browser. The build no longer runs a spread model; `scripts/spread_trial.py` keeps the test of D-028.
- **Population per settlement:** each HRSL pixel goes to the nearest settlement within 2.5 km; a town name gets no share where its neighbourhoods are mapped. These are not official neighbourhood figures.
- **Records: SQLite from the Python standard library.** One desk and few writes do not need a database server, and a single file is easy to back up. PostgreSQL would be the step for several desks. The log is append-only (update and delete are blocked by triggers), so earlier wind values and plans stay readable. Entries hold time and duty, never a person's name, and are marked as identity not verified.
- **Drills only:** the API accepts no real incident until login and permissions exist. The server is bound to the local address.

## D-031 Pilot: forecast wind, drawn fire boundary, closed roads
- **Forecast wind:** `GET /api/weather` returns the current value and the next 12 hours at 10 m above ground. The first source is Open-Meteo: no key or account, CC BY 4.0 data. Its free API is for non-commercial use without a service guarantee, so an operational installation needs an agreement or another source. A source is one function in `src/saat72/api/weather.py`, selected with `SAAT72_WEATHER`. Only a position rounded to 0.01° (about 1 km) leaves the server, and answers are cached for 10 minutes.
- **Always a forecast, never a measurement:** the screen labels it as an estimate and says that valleys and coasts can differ. When a forecast is recorded, the server fetches the value itself, so an entry marked as forecast cannot be typed in by hand. If the source fails, nothing is recorded and the user is asked to enter the wind.
- **Recorded wind does not change by itself:** the plan refers to the recorded value. The screen compares it with the current forecast and the next 12 hours and warns when the direction turns by 45° or more (at 10 km/h or more) or the speed rises by 15 km/h or more. These limits are screen choices, not validated thresholds.
- **Below 5 km/h no direction is shown,** because light wind keeps changing direction.
- **Fire boundary:** drawn by hand, 3–200 points, refused if it crosses itself. Distances are then measured from the boundary, and rings and wind sector start from its outer hull. The area is a rough figure from the drawing.
- **Closed roads:** a click near a road stores a point on it and its name from the base map, if known. Only the point is marked. No route is calculated and no other road is claimed to be open. When the online base map is not loaded the screen says so instead of claiming that there is no road.
- **Labels in separate map sources:** a slow font download no longer delays the wind sector, closed roads and facility markers.

## D-032 Pilot: offline base map
- **Why:** roads, water, terrain shading and fonts came from public servers. A disaster is when the connection is most likely to fail, and a missing road layer looked like "no road here".
- **What:** `scripts/build_basemap.py` writes one SQLite file, `data/panel/altlik.db`, with vector tiles (zoom 6–13: roads, rivers, water, bay names) and elevation tiles (zoom 6–12). The API serves them under `/api/map`. Fonts and land cover are static files of the site. Only the satellite picture and the wind forecast still need a connection.
- **Own tiles instead of downloaded ones:** the public tile service limits offline downloads to 3,000 tiles each, started by a user. Zoom 14 alone would be about 10,000 tiles. The country extract of OpenStreetMap was already on disk and GDAL, already a dependency, writes vector tiles. GDAL writes one layer per file here; the tiles are protocol buffers, so layers are joined by appending bytes.
- **SQLite instead of PMTiles:** the server already uses SQLite from the standard library, so neither the browser nor the server needs a new package. A folder with thousands of small files would be slower to copy.
- **Sea:** built from the coastline (land lies left of the line in OpenStreetMap); closed coastlines are islands. Islands missing from the country extract (Kos, Symi, Rhodes) are added from ESA WorldCover.
- **Elevation in 0.5 m steps:** it is used for shading only, and the files shrink to about a third.
- **Distribution:** the file is part of the demo data package. Without it the screen reports that the road map is not loaded.

## D-033 Pilot: people present at night, by month
- **Why:** resident numbers alone mislead in a tourism province. In August 2025 licensed facilities in Muğla held about 171,500 guests per night on average, in February about 3,800.
- **Official part:** the Ministry of Culture and Tourism publishes overnight stays per province and month and per district and year (2025; facilities with an operation or basic licence). The twelve months add up exactly to the annual figure. A district's month is its share of the year times the provincial month, so all districts are assumed to have the same season.
- **Estimated part:** stays of a district are divided among settlements by the accommodation mapped in OpenStreetMap, in three ways (all places equal, by type, by area). The screen shows the lowest and the highest result with a further 25% on each side, added to the resident estimate, for the month of the incident.
- **Test** (`scripts/check_visitors.py`, `reports/visitor_shares.csv`): the same map data were used to predict the district shares and compared with the official ones. Stays put in the wrong district: 11.9% by type, 14.7% equal, 18.0% by area. By type, the error is within 25% in the four districts with the most stays (Bodrum, Marmaris, Fethiye, Ortaca), 40% in Milas and far larger in small ones such as Ula. Division inside a district cannot be tested with open data.
- **Not included:** second homes, day visitors, boats and unlicensed rentals. The screen says so. The real number in summer is therefore likely higher.
- **Rejected:** a mayor's statement of about 4 million people in summer (2020, whole province), because it is not a measurement; night-time lights, because they need calibration data that are not available here.

## D-034 Pilot: changes after the first trial with an untrained person
- **Trial:** one person tried the screen (25 December 2026). They could not tell directions, did not understand where the fire was going or where the wind value came from, and found the task list confusing and unrealistic. One trial is not a measurement; the five-minute target is still untested.
- **Direction:** the map always points north, with a compass and the names of the four directions around the fire. The first card answers "where is the fire going" with the direction the wind pushes, and up to five settlements in that direction carry the same numbers in the list and on the map. Numbers follow distance, not arrival time, and the screen says so.
- **Wind:** the forecast option states its provider, the time and that it is not a measurement. Manual entry uses eight direction buttons and four strengths described by what trees do (Beaufort scale) instead of a number only.
- **Tasks:** grouped by first 15 minutes, first hour and later, each with a responsible unit and a started / finished time. Progress can be recorded only for tasks in the approved plan.
- **Teams and vehicles:** a record with type, number, place, task and state. Municipal teams are assigned; aircraft, fire engines, ambulances and other outside resources are only requested, because the forestry administration and the other agencies decide about them. The screen sends nothing to any agency and says so. A request without an answer for 10 minutes is highlighted (own choice, not an official limit).
- **Fire boundary:** starts as a small circle whose points are dragged; saving requires at least one change so that the starting shape cannot be recorded as an observation.
- **Fire stations:** 37 instead of 10. The list is from the 2023 activity report of Muğla Metropolitan Municipality; those without an open address are placed at the settlement centre and drawn hollow with the note "approximate".
- **Not verified:** the added tasks and vehicle types come from the regulation, the provincial risk plan and general preparedness practice, not from a municipal officer.

## D-035 Pilot: place search, saved places, wider zoom, detailed Fethiye
- **Zoom:** from the whole country (zoom about 5) to single buildings (zoom 20). Beyond Muğla only province and country outlines are drawn (Natural Earth), so an operator who zooms out sees where they are instead of an empty page. Faster mouse wheel steps.
- **Search on our own server:** settlements, streets, house numbers, businesses and public buildings are in one full-text index (SQLite FTS5, part of the standard library) inside `altlik.db`. A public geocoding service was rejected: it would need a connection during a disaster, its usage rules forbid search-as-you-type, and the text typed by an operator would leave the building. Letter marks and abbreviations do not matter ("carsi cad" finds "Çarşı Caddesi"); if a number or spelling is not found, the nearest results are shown with a note saying so.
- **Limits of the addresses:** Turkey has no open address register. House numbers come from OpenStreetMap and from the addresses of businesses, so many homes cannot be found by number; the street can.
- **Business names:** OpenStreetMap first, then Overture Maps places that OpenStreetMap does not have within 150 m under a similar name. Only name, type, address and position are downloaded, no phone, e-mail or social media. Records without a type or with a confidence below 0.8 are left out, and so are military sites.
- **Contact details removed:** some owners write a phone number, e-mail or web address into the business name or address. The build strips them; the package was scanned again after that.
- **Position check:** 1,126 names occur exactly once in both sources. The median difference is 23 m, but 19% are more than 1 km apart (an upper bound for errors, because some are different places with the same name). Beaches, peaks and historic sites were the worst and are not taken from Overture. Hospitals, schools, police and other public buildings known only from Overture can be found by search with the note "position not verified" but are not drawn on the map.
- **Buildings around Fethiye** (Göcek to Seydikemer): OpenStreetMap outlines, filled up with Microsoft building footprints where OpenStreetMap has none. Footprints on water are removed: they are boats. Heights are unknown and not shown.
- **Land cover near Fethiye:** the original 10 m data instead of the 20 m version, with class edges smoothed for reading. The smoothing adds no information.
- **Fire station positions:** 14 stations moved from the settlement centre to the position in Overture. Check: for five stations whose position was already known from OpenStreetMap the two sources differ by 15 to 50 m. The remaining ones stay marked "approximate". Stations that appear only in Overture were not added.
- **Saved places:** the operator names a view and returns to it with one tap; stored in the server's database, not in the browser. A removed place is marked, not erased. At most 30.

## D-036 Pilot: 3D terrain
- **What:** a "3D" button tilts the map over the real terrain (MapLibre's own terrain, elevation tiles already in the offline map). Heights are to scale, not exaggerated. The map can be turned with two buttons, the right mouse button or two fingers; the compass turns with it.
- **2D stays the default:** reporting a fire, drawing the boundary, closing a road and printing return to the flat, north-up map. On a tilted map a tap on a slope lands in the wrong place, and points behind a ridge are hidden.
- **Buildings stay flat:** open data has no building heights for Muğla, and invented ones would look like facts.
- **Limits:** elevation is about 30 m fine, so small gullies and walls are not visible. 3D is a view only; no fire behaviour is calculated from it. Speed on an old office computer has not been measured.

## D-037 Pilot: settlements with a single road, and settlements cut off by a closure
- **What:** before a fire, the list of settlements that have only one road out (152 of 885 in the province, 7 in Fethiye). During a fire, the settlements that no vehicle can reach any more because of a closed road or the drawn fire boundary, and those whose only road crosses the area the wind pushes the fire towards. Both appear in the status view, on the map, in the proposed tasks and on the printed form.
- **Method:** the road network is a graph of junctions from OpenStreetMap. A road is critical if removing it splits the graph (bridge edges, Tarjan). A settlement is the set of junctions within 400 m of its centre; if all of them reach the main network only through the same critical road, it has a single exit. Roads that leave the data area are joined to one "outside" node, so that a village at the edge is not reported only because the data ends there.
- **Alternative considered:** driving-time routing (OSMnx, OR-Tools). Rejected here: speeds and road condition are unknown, and an arrival time must not be shown. Connectivity needs no speed. The calculation uses only the standard library on the server and takes about 0.6 s per change.
- **Dirt roads** (`track`) never count as an exit, but the screen says when one exists. Private and closed roads, footpaths and roads under construction are left out.
- **Closures:** a closed point blocks the road within 80 m of it, and the opposite carriageway of the same road within 30 m. Every road that touches the drawn fire boundary counts as closed.
- **Tasks after approval:** see D-039.
- **Checks:** on 150 random networks the result equals an independent maximum-flow calculation. On the real network, closing the reported road of 45 randomly chosen single-exit settlements cut off all 45.
- **Limits:** the result is only as complete as OpenStreetMap; a missing road gives a false single exit, a wrongly connected one hides a real one. Width, surface, slope and load limits are unknown. Two roads that run close together count as two exits although one fire can close both. Nothing has been verified in the field.

## D-038 Pilot: water, fire stations and ways out over open roads
- **What:** the closest point a vehicle can reach near the fire; from there the nearest water points and fire stations by road; for settlements in the danger area a road out to the nearest large settlement. Distances in km only: speed, width, surface and one-way rules are unknown, so no travel time is shown.
- **Method:** shortest path (Dijkstra) on the same road graph as D-037, without closed roads and roads touching the fire boundary. Local streets count 1.5 times and minor roads 1.15 times their length, so that a tanker is sent over larger roads (own choice).
- **Water:** ponds, lakes and reservoirs from 1,000 m², pools from 100 m², hydrants and tanks from OpenStreetMap, at the point of the shore nearest to a road and at most 300 m from it. Left out: pools marked private, storage tanks without "water" as content (they may hold fuel), old cisterns, rivers and streams (dry in summer). Whether water is there and may be taken is unknown, and the screen says so.
- **Own water points:** the operator can add hydrants, tanks, pools and ponds; they are stored in the server database and marked "added by hand". The official hydrant list is not open data, and this is the place to enter it. A removed point is marked, not erased.
- **Danger area:** the painted 5 km wind sector plus 1 km around the fire. Roads inside count 5 times their length, so the route leaves the area quickly but does not take an extreme detour. The destination has at least 2,000 residents, is at least 5 km from the fire and not straight downwind (30 degrees to each side, up to 15 km). All of these are own choices, not official values. A first version excluded everything up to 30 km downwind; it sent Kayaköy 24 km around instead of 7 km to Ovacık and was changed.
- **Limits of use:** the evacuation order belongs to the district governor; the screen calls this preparation. The destination is not an assembly area. The number of bus trips assumes that everybody takes a 45-seat bus and is an upper value.
- **Checks:** on 60 random networks all distances equal NetworkX, and the drawn line has the written length.
- **Speed:** on the development laptop about 1.5 to 1.8 s for the exits and 1.2 to 2 s for water and ways out after a new fire boundary (8 to 200 corners). Points outside the bounding box of the danger area skip the exact distance; results are identical to the version without this step, and the slowest case went from 7.9 to 1.0 s. The plan can be approved only when the road calculation is finished, so that no road task is missed. Slower office computers were not measured.
- **On the screen:** water and ways out are closed by default and show one summary line; marking the boundary and closed roads comes first.
- **Temperature and humidity:** shown next to the wind as a forecast, for information only; they do not change the tasks. If the source does not send them, the wind is still shown.

## D-039 Pilot: what changed since the plan was approved
- **What:** after a change of wind, boundary or roads the tasks page lists the differences between the approved plan and the new proposals: new, changed, no longer needed. The operator applies them one by one or all at once and approves the plan again. This replaces the automatic update of road tasks from D-037, because the operator should see what changes.
- **Rules:** tasks that were edited, added or unticked by the operator are not touched. A task that has already started keeps its record; its new version becomes a separate line.
- **Printed form:** shrinks by up to 20% so that it stays on one page; a longer form continues on a second page.

## D-040 Earthquake: no shaking intensity on screen, distance bands instead
- **Test:** the intensity formula of Allen, Wald and Worden (2012) was compared with public "Did You Feel It?" reports (USGS) of 38 earthquakes in the region, 326 cells of 10 km (`scripts/check_shaking.py`, `reports/shaking_check.csv`). Rule fixed in advance: at least 80% of the reports inside the shown range, also where shaking is strong.
- **Result: not passed.** The mean error is 0.74 intensity units, the same as a constant value (0.74) and slightly worse than distance alone (0.72). The ±1.4 range holds 84% of all reports but only 60% where the formula predicts 5 or more. A soil term did not help.
- **What distance can say:** of two places whose distance to the focus differs at least 1.5 times and whose reports clearly differ (by 0.5 or more), the nearer one was shaken more in 93% of the pairs (1,352 pairs, 22 earthquakes).
- **So:** settlements are grouped in bands by focus distance (limits at 1.5, 1.5² and 1.5³ times that of the nearest settlement). Inside a band the distance order means nothing, so the more populated place comes first.
- **Limits:** the reports are uneven and there are few large events. In a large earthquake the fault breaks over tens of kilometres; from M 6.5 the screen says so and tells the operator to trust the field reports. An unknown depth is taken as 10 km. Both values are own choices.

## D-041 Pilot: municipal earthquake desk (drills)
- **Question on screen:** where to look first in the district. Order: places with a reported collapse or fire, places that could not be reached, then places not yet asked by band and population, then places with no collapse. No number of collapsed buildings or casualties: building age and type are not open data.
- **Not used:** the number of buildings, because the population data are themselves derived from buildings and would count the same thing twice.
- **Start:** from the lists of AFAD and USGS (merged, since AFAD keeps only recent weeks and either may lack an event), by hand, or the 25 April 1957 Fethiye earthquake (M 7.3, ISC-GEM) as a drill. The server writes the listed values itself. If a source does not answer, the screen says so.
- **Field reports:** a collapse or fire marked on the map counts for the nearest settlement. A fire can be opened as a wildfire incident linked to the earthquake. Closed roads give the settlements without vehicle access (D-037).
- **Assembly areas:** entered by the municipality; OpenStreetMap has none in Fethiye. The official list was found later (D-046).
- **Tasks:** only municipal work under the regulation on disaster response services (2022). Search and rescue belongs to AFAD, evacuation orders to the governor and district governor, damage assessment to the ministry. From M 5.5 (own choice) a task asks to check the official tsunami warning; tsunami is not calculated.
- **Not verified** with an officer. The full text of the national response plan (TAMP) could not be reached.

## D-042 Flood and landslide: no hazard prediction on screen
- **Test:** does low ground next to a stream separate the settlements that were flooded? Streams and the height above them were computed from the terrain (about 60 m grid, `scripts/build_drainage.py`), because streams in OpenStreetMap are incomplete. Tuned on the Eşen valley settlements named in the 2010 regional flood plan of DSİ; tested on 34 settlements in the other districts named in reports of the 2018–2026 floods (`scripts/check_flood.py`, `reports/flood_check.csv`).
- **Rule fixed in advance:** at least 80% of the flooded places marked, at most 40% of all places marked, and an ordering (AUC) at least 0.05 better than "more populated" and "lower lying".
- **Result: not passed.** 71% of the flooded places were marked, but also 52% of all places. AUC 0.65, against 0.88 for population and 0.74 for low elevation. Çiftlik, one of the places hit in December 2026, was missed.
- **Why:** small catchments and coastal plains, culverts, canals and changed stream beds are not in the terrain data. The population result is partly an artefact: news reports name populated places more often, and an unnamed place is not a dry place.
- **Not repeated** with other settings, since the test list had been seen.
- **Landslide:** not predicted either. The official 2013 hazard analysis for Fethiye ties the slides to one rock formation and says that similar slopes elsewhere do not move; the geological map is not open data. Only the few officially recorded places and dated reports are used.

## D-043 Pilot: municipal flood and landslide desk (drills)
- **Question on screen:** whom to call first. Order: places with people trapped, flooding or a landslide reported, places that could not be reached, places with an earlier flood or landslide on record (newest first), then the more populated ones. Every record shows its year and source. The screen says that the order is not a forecast and that the records are incomplete.
- **Records:** `data/reference/mugla_floods.csv` and `mugla_landslides.csv` (place, date, source link; no text taken over).
- **Rain:** past and next 24 hours from Open-Meteo for the district centre, marked as a model estimate. Compared with four announced totals the model gave 137 of 158 mm, 91 of 112 mm, 36 of 75 mm and 73 of 150 mm. For the Fethiye flood of 12–13 December 2026 the archived forecast has only 29 mm and the later reanalysis 130 mm. A low value is therefore no reassurance; the screen says so and points to the state weather service. Rain changes neither the order nor the tasks. A series with missing hours is not shown.
- **Shared with the earthquake desk:** check list, map marks, closed roads, assembly areas, plan changes, printed form.
- **Tasks:** municipal work only. Rescue from water goes to 112, large machines for streams are requested from DSİ, the evacuation decision belongs to the district governor. Compiled from the 2022 regulation, the work announced during the December 2026 flood and general preparedness; not verified with an officer.

## D-044 Pilot: shaking range and low ground near streams shown as estimates
- **Replaces** the "not shown" parts of D-040 and D-042. The test results there stay valid.
- **Shaking:** the formula of D-040 with a wider range: ±2 degrees where it predicts 5 or more, ±1.5 below. In the leave-one-earthquake-out test a range of ±1.86 to ±1.95 holds 80–82% of the strong cells and ±2.17 holds 90%. As displayed (rounded to whole degrees) the range holds 94% of the strong cells and 97% of all cells; the width was chosen after seeing the data. This meets the 80% rule, at the price of a range of about five degrees.
- **Limits:** no soil term, largest tested earthquake M 7.0, reports mostly in the lower half of the range where shaking is strong. It does not change the check order, and no damage is derived from it.
- **Low ground near streams:** ground at most 8 m above a stream that drains at least 5 km², as a map layer and as people per settlement (`scripts/build_lowland.py`). It did not pass its test, so the screen states the result (24 of 34 flooded places found, 10 missed) and names Çiftlik as a missed place.
- **Not used for the call order:** marked places first lowers the AUC from 0.88 to 0.78; weighting population by the share on low ground does not raise it (0.86–0.88).
- **Nothing is written when the estimate is zero,** so that a missing value is not read as "safe".

## D-045 Pilot: flooded neighbourhoods and areas on the map, grouped marks
- **Problem:** in a trial drill the flooded coast had to be marked with eight separate pins. The pins, the trapped-people marks and the numbered places covered each other, and the extent of the water could not be seen.
- **Whole neighbourhood:** one tap colours it. The boundary comes from OpenStreetMap, which has 55 in the province (20 in Fethiye). A place without a boundary gets a circle of fixed size on screen; no boundary is invented.
- **Drawn water area:** freehand, reduced to at most 28 corners that can be dragged. It is stored as one report with its outline; the server rejects a line that crosses itself. Every neighbourhood it touches counts as flooded in the call order and gets a thin outline, not the full colour. The population shown is that of the whole neighbourhoods and the screen says so.
- **A single flood pin** from an earlier record does not colour a neighbourhood.
- **Marks:** one symbol per kind; marks closer than about 58 pixels are merged into one label with a count per kind. Place names move aside instead of being covered.
- **Low ground near streams** (D-044) is drawn fainter, so that an estimate is not taken for reported water.
- **Closing from the list:** each open incident can be closed there after a confirmation. The record stays; it cannot be reopened.

## D-046 Pilot: earthquake desk without a magnitude, official assembly areas, readiness screen
- **Start without values:** in the first minutes the magnitude and the epicentre are not known. An earthquake incident now needs only the district. Settlements are then ordered by reports, unreached places and population; there are no distance bands and no shaking range. The values are added later as a log entry and the reports stay. The tsunami check is always on the task list while the magnitude is unknown.
- **Assembly areas:** the district governorship of Fethiye publishes 131 areas in 33 neighbourhoods with coordinates (9 July 2021). They are on the map, in the settlement list (nearest area, straight line), in the tasks and on the printed form. The date is shown, since the list may have changed. For other districts the screen says that the data are missing. Two areas lie outside the open boundary of the neighbourhood written in the list; they are named on screen, not moved.
- **Readiness screen:** for the time without an earthquake: people living more than 1 km from an area (30 m population grid, own limit, about a 15-minute walk), places on soft ground, single-exit settlements, health and fire stations, and what must be asked from the municipality.
- **No readiness score:** building age and type, the size and equipment of the areas and the approved microzonation map are not open. One number would hide that.
- **On the flood map** the official areas are off at the start, since some of them can be under water.

## D-047 Pilot: soft plain ground as an estimate
- **Estimate:** ground with a mean slope below 5% over 300 m, parts under 0.25 km² removed (`scripts/check_ground.py`). The limit comes from the slope and Vs30 table of Wald and Allen (2007), not from the local data.
- **Test:** against the published geological map of Fethiye (Işık et al. 2016, Figure 1), about 100 m point spacing. Rule fixed in advance: at least 80% of the young deposits marked and at most 20% of the rock.
- **Result: just missed.** 74% of the young deposits and 0% of the rock are marked. The missed parts are slope debris and narrow valley floors. Not tuned further. Shown as an estimate with this result, and the screen says that unmarked ground is not proven safe.
- **It does not say where liquefaction occurs.** All 40 boreholes of the 2016 study lie on marked ground, but for an M 7.0 earthquake 15 show none, 16 low and 9 moderate or high severity (higher value of the two methods). The estimate cannot separate them, so the boreholes are drawn as measured points. Their positions were read from a figure and can be about 100 m off.
- **The studies differ:** the 2016 study finds mostly low severity; Türe and Çelikkollu (EGU 2025, 256 boreholes) report up to very high hazard toward the coast. Their map is not open. The screen states both.
- **Not used** for the check order, and no damage is derived from it.

## D-048 Pilot: coast section for tsunami inside the earthquake desk
- **No separate desk:** a tsunami here mostly follows an earthquake, and a rupture between Rhodes and Fethiye can bring the wave within 20 minutes (Yalçıner et al. 2008). A new screen cannot be learned in that time. A button "tsunami warning" opens the earthquake desk for a warning without a felt earthquake.
- **Is it relevant?** The catalogue of Altınok et al. (2011) lists a run-up of 1.8 m in Fethiye in 1851 and flooding 250 m inland in 1956. Yavuz et al. (2022) compute waves of about 3.5 m and flooding up to 1 km inland. No yearly probability was found, and none is shown.
- **Low coast:** ground at most 10 m above sea level, at most 2 km from the shore and connected to the sea through such ground (`scripts/check_coast.py`). 10 m is the computed wave plus the error of the elevation data; 2 km is twice the computed distance.
- **Test:** against the computed flood area in Figure 11 of Yavuz et al. (2022, CC BY 4.0), digitised at 10 m per pixel. Rule fixed in advance: at least 95% of that area inside the low coast, and the low coast at most 3 times as large. **Result: passed,** 99.6% and 2.2 times. The figure stops north of the town's southern shore and does not cover other districts, so the estimate is untested there. It is compared with another model, not with an observed tsunami.
- **High ground:** 30 m above sea level or 3 km inland, the general advice of the Red Cross and NOAA. The nearest such junction is found over the road network (`scripts/build_coast.py`). Distance only, no walking time. Some routes may run along the shore first.
- **Findings for Fethiye:** about 22,700 residents on the low coast, 17,700 of them more than 1 km by road from high ground; 45 of the 131 official assembly areas and 7 health sites, among them the state hospital, are on it.
- **With a warning:** those 45 areas are marked "do not go", coastal places are given only areas on high ground, coastal village heads are called first, and all teams leave the low coast. The evacuation order belongs to the governor and district governor. No arrival time or water depth is shown.
- **Without a warning** the screen says that strong shaking or a receding sea is itself the signal.

## D-049 Pilot: walkthrough of the four disasters, one order and assembly areas everywhere
All desks were walked through at laptop (1366×768) and phone size. Changes:
- **One order:** with a tsunami warning the call task named coastal places first while the list, the map numbers and the form still started with the largest inland place. The order is now computed in one place (`checksOf`) and used by all four. Reports and unreached places still come first.
- **Start buttons first:** the buttons for a new incident stood below the open incidents and slid off the phone screen as the list grew. They are now at the top.
- **Wildfire:** the task said there was no list of assembly areas, although the 131 official ones had been added. It now suggests the nearest area that is at least 3 km from the fire and not downwind (90° sector, 15 km). The list was made for earthquakes, so the text asks to confirm the place and that its road does not pass the fire.
- **Flood:** the task suggests official areas that are outside the low ground near streams (one cell of margin, about 60 m), outside the low coast and outside reported water. 68 of 131 areas lie low near streams, 42 remain after both filters. The low-ground estimate missed 10 of 34 flooded places (D-042), so the text asks to check that the place is dry, and the excluded areas are not marked as forbidden on the map.
- **Distances** under 1 km are written in metres.

## D-050 One application: the municipal desk; explanations in one place
- **The satellite study leaves the application.** Two interfaces with different users and vocabulary (250 m cells, model scores against neighbourhoods and tasks) made the application hard to explain, and the study covers cities outside Muğla. Code, models, reports and results stay in the repository. The last version with its panel is commit `2cb0b5a`. Its API, the PDF report module and the deck.gl packages are removed with it.
- **Explanations in one window.** Sources, dates, test results and limits were repeated as notes on every screen and were not read. They are now in one window, "Veri ve kaynaklar". Three things stay where the user acts: the drill strip, the small "tahmin" label on every estimate, and the prototype note on each printed form.
- **Reporting an incident uses the side column, not a pop-up.** The column widens, the map shrinks and fits the province, and the chosen district and epicentre are visible while the form is filled in.
- **Three ways to give an earthquake:** recent list, by hand, simulation (for now the 1957 earthquake). Starting without a magnitude (D-046) is kept as a link.
- **The working district is outlined** in the main colour and the other districts are slightly faded. The outline fades out when zoomed in, where it would run along the shore and hide the places there.
- **Soft plain ground is no longer a headline number.** About 63% of the residents of Fethiye live on it, so it does not tell places apart. The boreholes do. The estimate stays as an optional layer (D-047).
- **Layers start with what the disaster needs**, for example assembly areas for an earthquake and low ground near streams for a flood, and are grouped as view, places and risks.

## D-051 Registered teams, one-tap assignment, summary at the top
- **Teams are records, not counts.** "Two loaders" cannot tell which one is free or where it is. A municipal team now has a name, a type and a base settlement. The number of teams of the municipality is not open data, so the list starts with 19 entries marked "örnek"; editing an entry removes the mark, and all idle examples can be removed at once. Names of people, phone numbers and plates are not asked for.
- **One duty at a time.** The server refuses a team that is on duty in any open incident, so two desks cannot send the same team. Closing the incident frees its teams.
- **Nearest first, straight line.** Free teams that fit the task are sorted by straight-line distance from their base. No travel time is shown: road state is not known and the base is a settlement centre, not a garage. The screen sends no message to a team; it says to call them.
- **Outside agencies are requested, not assigned.** Ambulance, fire service, AFAD and forestry units have no register here, only a count and an answer.
- **During a tsunami warning** places outside the low coast are proposed first, choosing a place on the low coast shows a warning, and a team already sent there appears in the summary. It is a warning, not a block, because these settlements also have ground above the low coast.
- **Summary before details.** Four counts and at most three rows that need attention, derived only from what is recorded: reports without a team, requests unanswered for 10 minutes, places cut off by road, first tasks not started. Background information about the district moved to the end of the screen, closed.

## D-052 Timed drill with a report card
- **The server owns the clock, without a timer.** Whenever a record is read, everything that should have happened by then is written to the log with the time it was due. A reload, a closed tab or two open screens give the same drill, and the rules are tested with a fake clock.
- **Compressed, and said so.** Reports that would spread over hours arrive in ten minutes. Teams leave, arrive and finish by fixed rules (a farther team arrives later) so that the few loaders run out and must be chosen. These are not travel time estimates, and the source window says it.
- **No single score.** The card lists each report with the time until a municipal team and an outside agency were recorded, and a sentence on what to do better. "In time" is two minutes, chosen for the drill, not an official limit. Work whose time had not run out when the drill was ended early is not counted.
- **The low coast is part of the lesson.** One fire is reported on the low coast during the tsunami warning. The time for the municipal team starts when the warning is lifted; sending one earlier is listed as a mistake. The summary, in every incident, no longer offers to send a team there while a warning is on.
- **Collapses are reports, not a forecast.** The three collapses of the earthquake scenario name a place in the way a call would. No number of damaged buildings is shown.
- **Pausing** stops the clock and blocks entries. Leaving for the incident list pauses the drill.
- **Wildfire has no timed drill yet:** its events would need a fire that grows over time, and the spread model has not passed its test.

## D-053 Field screen for teams and neighbourhood heads
- **One question per role.** A team needs "where, why, what next"; a neighbourhood head needs "what is asked of me". The screen shows only that, with one large button for the next step. The place, closed roads and the safety rule of the hazard are on the same page.
- **Same log, own role.** Entries are written with the role of the unit (for example Zabıta) and "identity not verified". No name, phone number or device position is taken: a report belongs to the place of the duty or the neighbourhood.
- **Desk and field can write at the same time.** The server refuses a step backwards and refuses to reopen a finished or withdrawn duty. The refusal is shown on the phone.
- **Weak connection.** An entry that cannot be sent waits on the phone and is sent in order when the connection returns. Its time in the log is the time it reached the desk.
- **Support requests** (more people, ambulance, machine, road closed) come first in the summary of the desk. A request disappears when another unit is recorded for that place or the team withdraws it.
- **Not open to the network.** Anyone who can reach the server could write as any team. Until login exists the server answers only on the computer it runs on, so the field screen is tried there in a second window.

## D-054 Phones in a drill: a second, narrow server behind a PIN
- **The desk stays on 127.0.0.1.** Opening the whole application to the network would let anyone close incidents or change plans. The field screen gets its own small server on another port, started only when the desk asks for it.
- **What a phone can do:** read open incidents and teams, move a registered unit one step forward, send a field report, ask for support. Place, type and team of a unit are taken from the record, not from the phone. Everything else is refused.
- **PIN:** six random digits, new at every opening, shown only on the desk computer. Five wrong tries per phone and minute; after 30 wrong tries in total the door closes. It also closes after four hours. The phone keeps an HttpOnly, SameSite=Strict cookie.
- **Private networks only.** If Windows marks the network as public, or the answer is unclear, the door does not open.
- **Known limits:** the connection is plain HTTP, so someone on the same network could read it; the PIN identifies the drill and not the person, so entries stay "identity not verified". Real incidents still need proper accounts and encryption.
- **Not chosen:** a tunnel or cloud service (needs an account and sends drill data outside), and a self-signed certificate (phones show a frightening warning that people would learn to ignore).

## D-055 Opening screen
- A first-time visitor sees one sentence on what the tool is for and three steps, each shown on the live map with a marked example instead of drawings. The example data never reaches the incident log.
- It opens by itself once and later from "Nasıl çalışır?". Animation stops when a step is chosen and does not run when the system asks for reduced motion.

## D-056 Jobs go to departments, not to numbered teams (replaces the team list of D-051)
- **Reason:** a desk does not know "Zabıta 2"; it calls the head of Zabıta, who knows who is on duty. The disaster regulation says the same: the manager of a working group directs the teams of that group. The list of numbered teams was invented data in a shape no municipality keeps.
- **Now:** ten departments from the 2025 activity report. A job is asked, accepted, on the way, at the place, finished, or declined with a reason. The number of teams a department can send is empty until the department states it.
- **Which department gets which job** is a proposal. The report supports one part of it: the water tanker belongs to Temizlik İşleri.
- **Timed drill:** a department works on two jobs at a time and queues the rest. This is a rule of the drill, not a capacity.
- **Old records** with a team name stay readable.

## D-057 Marks stay within reach
- The marks were at the end of the side panel, so marking needed scrolling while something was happening. They are now a fixed bar on the map, and a long press or right click offers the same marks for that spot. After a mark, a small card offers the next step (pass to a department, undo).
- The side panel keeps the list of reports, not a second set of buttons.

## D-058 The neighbourhood head can say more, and gets an answer
- Reports carry a count, whether people are inside (yes, no, unknown) and a note of up to 300 characters. The state of the neighbourhood (road, water, power, phone, needs) is a separate record that replaces the previous one on screen, never in the log.
- **No personal data:** notes with ten or more digits in a row are refused, since they are phone or identity numbers.
- The desk marks a message as seen, answers it or passes it to a department, and the phone shows this. A message nobody confirms leaves the sender guessing and calling again.
- Every field screen has a visible way back, and the back button of the phone works.

## D-059 Readiness: a list of gaps with an owner, still no score
- **From numbers to work.** The screen gave facts without saying what to do. Each gap now has a reason, an action, a proposed department, the places, a status (open, planned, done) and a note. Gaps come from the data, so a gap that disappears from the data disappears from the list.
- **"Who is cut off if this road closes?"** uses the road graph of D-037 and writes nothing to the incident log. Settlements that share the same only road are shown together (Faralya, Kabak and Hisar, about 1,200 people). It says what depends on a road, not which road will fail.
- **Unknowns are listed** with the office that has them, instead of being left out.
- **15 km** to health and fire services is our own limit, in a straight line.

## D-060 Map layers: only those with enough records
- Added from OpenStreetMap: pharmacies, police, markets, bridges, harbours, fuel, camp sites; and from data already in the project: past floods and landslides, single roads, population density.
- **Left out:** hydrants (one record in Fethiye). A nearly empty layer reads as "there is none".
- Layers with hundreds of points are small dots from afar and get letters and names when zoomed in.

## D-061 Where a helicopter can land
- **Two kinds of place, drawn differently:** helipads recorded in OpenStreetMap (41 after pads next to each other are joined) and football fields that are large enough (44). The first count found one helipad in the province because it looked only at points; most pads are drawn as areas.
- **Size rule:** the FAA manual asks for a clear square of 120 ft (37 m) for a large helicopter such as the H-60. The narrow side of a field must be at least 50 m, which leaves room for nets and light poles. Small caged pitches (halı saha) are mostly 20 to 25 m wide and are left out.
- **Evidence:** six places have news of a real landing (Fethiye city stadium 2026, Yalıkavak 2026, fields in Beldibi, Muğla, Düğerek and Kavaklıdere used by fire helicopters in 2021). They are marked so.
- **Left out:** military pads and unnamed pads next to them, and rooftop pads.
- **What it is for:** a settlement that loses its road now shows the nearest place for a helicopter. The readiness list gained two gaps: single-road settlements with no such place within 3 km, and fields that are also official assembly areas, since people must stay 60 m away from a landing helicopter.
- **Limits:** wires, poles, trees and locked gates are not in the data. The pilot decides; an official emergency landing place needs the opinion of the governor and a notice to the civil aviation authority.

## D-062 Place cards and layer lists
- **Every point layer answers two questions:** touching a mark on the map opens a card ("what is this?"), and the number next to a layer opens its list ("which ones are there?"). A row in the list moves the map and opens the same card.
- **The card shows only what is known:** kind, place in words, phone, opening hours, size, operator, a warning for the low coast, and the coordinates with a copy button. For a helicopter place the coordinates are also given in degrees and minutes, as pilots use them. Missing details are left out, not filled in.
- **Personal data:** mobile numbers in OpenStreetMap may belong to a person and are dropped when the file is built. Remaining numbers carry the label "not verified".
- **Opening hours** are translated only when they are simple. Complicated ones are left out, since a wrong reading is worse than none.
- **Lists** start with the district on screen. During a wildfire they are ordered by distance from the fire, otherwise by name.
- **Marks first:** if a report and a layer mark are at the same spot, the report card opens.
- **No list for calculated areas** (population density, low coast, soft ground): they are surfaces, not places.

## D-063 Field screen: disaster first, exact place, nothing lost, fuller answers
- **A neighbourhood head first picks the disaster** (earthquake, wildfire, flood). Two open incidents used to stand one above the other on the same page and could be mixed up. A tsunami warning is still shown before the choice.
- **Every kind of report has the small map**, including flooding, and a closed road can be pointed at as well. A flood report from a neighbourhood head is therefore a point and no longer colours the whole neighbourhood; the desk can still colour it.
- **Unsent text stays on the phone** (browser storage, at most three days) and is marked "not sent yet", with a button to send it. It is removed once sent. It is not sent by itself: a half-written sentence could mislead the desk.
- **Departments describe what they have:** teams, people on duty, when they can leave, vehicles and equipment of that department, shortages, waiting place and a note. When accepting a job they write who goes with what; when finishing, whether it is complete. An unfinished job returns to the "needs attention" list. All numbers start empty. "When can you leave" is the department's own word, not a computed time.
- **The list of vehicles per department is our proposal**; open sources give only the total fleet of the municipality.

## D-064 The desk opens dark with the satellite picture and remembers
- Theme, map view and, after a reload or a return from the field screen, the open incident, tab, layers and map position are kept in the browser. A fresh start opens the incident list.
- The satellite picture comes from the internet. If no tile arrives, the desk changes to the local map and says so; the saved choice stays.
- Printed forms always use the light drawn map, because a satellite picture is unreadable on paper.
- The field screen stays light, for reading in sunlight.
