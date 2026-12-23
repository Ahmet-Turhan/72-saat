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
