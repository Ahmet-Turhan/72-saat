# 72 SAAT – Disaster Response Decision Support

*[Türkçe](README.tr.md)*

A prototype for the person on duty at a municipal disaster desk in Muğla, Turkey. It answers one question for wildfire, earthquake, tsunami, flood and landslide: **what is happening, which neighbourhood comes first, and what should the municipality do now?**

It is a prototype for drills, not for operational use, and does not replace the forest service or AFAD.

## The municipal desk

All of Muğla is covered, with the most detail around Fethiye. The screen is made for someone without training: report the incident, read the situation, approve the tasks, print one page. Sources, test results and limits are collected in one window, "Veri ve kaynaklar".

![Wildfire desk: a drill fire at Kayaköy, the direction the wind pushes it, numbered settlements and the status column](docs/img/pilot-wildfire-desk.webp)

**Wildfire**

- **Situation** – wind (forecast or entered by hand), settlements downwind with distance and a range of people present, fire boundary drawn on the map.
- **Roads** – settlements with a single road out (152 of 885 in the province), settlements cut off by closed roads or the fire, a road out for each settlement in the danger area.
- **Water and fire stations** – nearest ones over open roads; hydrants and tanks missing from the open map can be added.
- **Tasks and vehicles** – proposals limited to what a municipality may do, tracked after approval. When wind, boundary or roads change, the differences from the approved plan are listed.
- **Marking on the map** – the marks of the disaster (collapse, trapped people, fire, closed road, boundary) stay in a bar on the map. A long press or right click asks "what is here?" at that spot.
- **Departments** – the desk passes a job to a municipal department (Zabıta, Fen İşleri, Temizlik İşleri and others from the 2025 activity report); the department decides which team goes and answers with "we take it" or a reason why not. Outside agencies are only recorded as requested. The situation screen opens with a summary, what needs attention now and what has come in from the field.
- **Timed drill** – ten minutes in Fethiye, earthquake with a tsunami warning or flood with landslides. Reports arrive one after another, departments answer and work on their own (two jobs at a time, a rule of the drill), and a report card shows what was handled in time, what was late and what was missed. Events and times are fictional and compressed.
- **Field screen** (`/saha`) – a phone layout with large buttons. A department tells the desk its teams, people, vehicles and shortages, sees its jobs, accepts or declines them, writes how far they are and how they ended, and asks for support. A neighbourhood head (muhtar) picks the disaster, reports collapses, fires or trapped people with numbers and a note, describes road, water, power and phone, lists needs, and sees the answer of the desk. Text that was not sent stays on the phone (D-063), and entries wait there while the connection is down. The desk itself only answers on the same computer. For a drill it can open the field screen, and nothing else, to phones on a private Wi-Fi with a six-digit PIN; this works on Windows when the app runs without Docker, and the connection is not encrypted.
- **Offline** – map, place search and calculations run on the local server; the wind forecast and the satellite picture need a connection. Records are append-only.

**Earthquake drills:** pick a recent earthquake (AFAD, USGS), enter one by hand or simulate the 1957 Fethiye earthquake (M 7.3). The desk gets an order for checking settlements by distance band and population; collapses, fires, unreachable places and closed roads reported from the field change that order and the tasks. Shaking is shown as a wide range (about five intensity degrees), which held 94% of the reports of strong shaking in 38 earthquakes (D-044). Damage is not estimated. The desk can also start with only the district, before the magnitude is known (D-046).

**Coast and tsunami:** a section of the earthquake desk. It shows the low coast (covers 99.6% of a published computed flood area, 2.2 times as large, D-048), the people there, the 45 official assembly areas not to use during a warning and the nearest high ground by road. No arrival time or water depth is computed; the warning itself comes from AFAD or Kandilli.

**Is Fethiye ready for an earthquake?** A screen for the time without an incident: the 131 official assembly areas, and a list of gaps computed from the data (people more than 1 km from an area, single-road settlements, people, areas, schools and health posts on the low coast, settlements far from health and fire services). Each gap has a proposed action, a department and a status with a note. "Who is cut off if this road closes?" can be tried on any road without opening an incident. Places where a helicopter can land (helipads and full-size football fields) are a map layer and are named for every settlement that loses its road (D-061). Touching any mark opens a card with what is known about it, and every layer has a list (D-062). What open data does not contain is listed with the office that has it. The list prints on one page. Ground risk is shown by 40 published boreholes; the soft plain (terrain estimate: found 74% of the young deposits on the published geological map, target 80%, D-047) is only a map layer, because most of the town lies on it. No single score is given.

**Flood and landslide drills:** the desk gets a call order for the settlements of a district: field reports first (people trapped, flooding, landslide, not reached), then places with an earlier flood on record, then population. Flooded neighbourhoods are coloured with one tap, or the water is drawn freehand; marks close together are merged into one label with counts (D-045). Rain of the past and next 24 hours is shown as a model estimate. Low ground near streams is a map layer marked as an estimate: it found 24 of 34 flooded settlements, but marks half of all places, so it does not change the order (D-042, D-044).

**What it does not do:** no arrival times. The spread model did not pass its test on held-out fires (D-028), so the screen shows only direction and distance. Distances come from OpenStreetMap and were not checked in the field. There is no login yet, therefore only drills can be opened; it is not for operational use and does not replace the forest service or AFAD.

Method, assumptions and checks: [docs/decisions.md](docs/decisions.md) (D-028 to D-050).

## Run the demo

Requires Docker. No GPU, no account, no API key.

```bash
git clone https://github.com/Ahmet-Turhan/72-saat.git
cd 72-saat
python scripts/demo_data.py get     # downloads the demo data package (~48 MB) and checks its SHA-256
docker compose up --build
```

Open <http://127.0.0.1:8000>. Drills are kept in `data/pilot/`. The map works offline; only the satellite picture, the wind and rain forecast and the list of recent earthquakes need a connection.

### Development

```bash
uv sync                                   # Python 3.12 environment
uv run pytest && uv run ruff check .
cd web && npm ci && npx vite              # interface on :5173, proxies /api to :8000
uv run uvicorn saat72.api.app:app --port 8000
```

Rebuilding the full pipeline needs the raw data (tens of GB) and the scripts in `scripts/`; sources and licences are listed in [data/SOURCES.md](data/SOURCES.md). Areas, events and fleets are configuration (`configs/`), so a new area is a configuration change. Design decisions are recorded in [docs/decisions.md](docs/decisions.md).

## Technical study: from satellite images to team tasks

The project started with this study: **where should ground teams and drones go first after a major earthquake, in what order, and why?** Reference event: the 6 February 2023 Kahramanmaraş earthquakes. Three study areas (İslahiye, Antakya, Osmaniye) make up the headline results; Kahramanmaraş is reported separately as a hard case.

Its code, models and reports are in this repository. Its interactive panel is no longer part of the application; the last version with it is commit [`2cb0b5a`](https://github.com/Ahmet-Turhan/72-saat/tree/2cb0b5a): `git checkout 2cb0b5a`, run the same commands and open `/dogrulama`.

![Coordinator view: building damage, cell priority, team positions and the 72-hour timeline](docs/img/panel-coordinator.webp)

### Pipeline

```
USGS ShakeMap ─┐
               ├─▶ pre-imagery estimate ─┐
population ────┘                         │
                                         ├─▶ 250 m cell priority + uncertainty ─▶ drone plan ─▶ team assignment ─▶ 72 h simulation ─▶ panel
Maxar pre/post imagery ─▶ building damage ┘        (explainable drivers)         (battery-limited)   (road travel time)
```

1. **Building damage** – a Siamese ResNet-34 classifies each building footprint (Microsoft Global ML Building Footprints) into the four xBD classes from pre/post-event imagery, with a calibrated confidence. Trained on xBD, validated in Turkey against Copernicus EMS (EMSR648).
2. **Prioritisation** – each 250 m cell gets a transparent score from damaged building area, population (Meta HRSL) and road access (OpenStreetMap), with per-component contributions. Uncertainty (model confidence, missing imagery, unreliable alignment) is kept separate. Until the first post-event image arrives, priority comes from ShakeMap intensity × population × buildings.
3. **Drone plan** – OR-Tools prize-collecting routing with a battery (endurance) limit per sortie, battery swaps at launch points. Drones first confirm high-priority cells and scan uncertain ones (task value = priority × uncertainty).
4. **Ground teams** – assigned by road travel time on the OSM network; drone-confirmed cells come first.
5. **Simulation** – SimPy, T+0 to T+72 h on the real event timeline, 50 paired runs with random wind and failures, compared with a simple method (grid scan for drones, nearest cell for teams).
6. **Decision panel** – map layers, priority list with reasons, fleet status, timeline, coordinator and field (tablet) views, Turkish and English.
7. **PDF report** – a printable A4 summary of the selected earthquake area at the time on the timeline: priority map, damage counts, priority list with reasons, drone and team tasks, simulation comparison (Turkish or English). Wildfire areas have their own version: area reached, threatened cells, aircraft tasks and validation.

### Results

**Damage, xBD test split** (36,292 buildings): pixel-level damage F1 0.70 (baseline 0.51), building-level macro F1 0.75 (baseline 0.54).

**Damage, Turkey vs Copernicus EMS** (threshold chosen out of region, headline areas): binary F1 0.30 (baseline 0.16), AUC 0.71. Transfer from xBD to Turkish cities is limited: footprint offsets, oblique post-event images (~40° off-nadir) and block-level EMS labels all reduce agreement. Single trainings that differ only in the random seed vary by up to 0.07 AUC, so the released model averages five of them and recalibrates the average (D-025, D-026); adding synthetic rubble examples made agreement worse (D-024). Details: [reports/damage_report.md](reports/damage_report.md), [model card](docs/model_card_damage.md).

**Planning, 50 simulation runs** – time until important cells are first observed (priority × uncertainty weighted, mean):

| Area | Simple method | Optimised | Optimised better in |
|---|---|---|---|
| İslahiye | 6.7 h | 5.7 h | 98 % of runs |
| Antakya | 14.7 h | 11.5 h | 100 % |
| Osmaniye | 9.7 h | 8.0 h | 94 % |
| Kahramanmaraş (hard case) | 11.3 h | 9.2 h | 98 % |

Ground teams reach priority-weighted cells 2.2–5.1 h earlier. No sortie exceeds its battery limit. Details: [reports/planning_report.md](reports/planning_report.md), [reports/priority_report.md](reports/priority_report.md).

Drone and team parameters are illustrative values based on published specifications; plans are model output, not records of a real operation.

### Wildfire module (Muğla, 2021)

The same grid, priority and panel run for four 2021 Muğla wildfires (Marmaris, Köyceğiz, Bodrum–Milas, Milas north). Copernicus EMS did not map these fires; EFFIS burnt-area perimeters (MODIS-based) are the reference.

![Wildfire view: cells reached by the fire, satellite hotspots, cell priority and aircraft tasks with their water sources](docs/img/panel-wildfire.webp)

- **Burned area** – Sentinel-2 dNBR (B8A/B12) with the threshold chosen on the other fires: F1 0.90–0.94 against EFFIS. A U-Net trained only on European CEMS Wildfire maps (post-fire image alone, no pre-fire image needed) reaches F1 0.90–0.96 on the same pixels (pooled 0.93 vs 0.92 for dNBR; 0.92 on the CEMS test split). The panel keeps dNBR: the gain is small next to the coarseness of the MODIS-based reference, and dNBR needs no GPU.
- **Spread** – NASA FIRMS hotspots give the time the fire reached each cell; every 6 h the priority uses only what was seen so far: threat (distance to the active front) × exposure (people, buildings) × road access. The threat score separates cells that burn in the next 24 h with AUC 0.86–0.97 (distance to all detections: 0.80–0.93).
- **Aircraft** – scooper aircraft and bucket helicopters are sent to cells near the front, refilling at the nearest sea or lake taken from OSM. Against a threat-only rule, priority-based tasking put more water on threatened, inhabited cells in two of four fires and less in two (fire behaviour and the effect of drops are not modelled).

| Fire | dNBR F1 vs EFFIS | U-Net F1 vs EFFIS | Threat AUC (24 h) | Comparison AUC |
|---|---|---|---|---|
| Marmaris | 0.94 | 0.95 | 0.93 | 0.91 |
| Köyceğiz | 0.90 | 0.92 | 0.97 | 0.93 |
| Bodrum–Milas | 0.94 | 0.96 | 0.95 | 0.88 |
| Milas north | 0.90 | 0.90 | 0.86 | 0.80 |

Method and numbers: [docs/decisions.md](docs/decisions.md) (D-022), `reports/fire_*.json`. Aircraft parameters and fleet are illustrative.

### Scenario mode (Fethiye)

Drill scenarios for an area without post-event imagery or reference data. They are labelled as scenarios in the panel and make no validation claim.

- **Earthquake, Fethiye** – the 1957 Fethiye earthquakes (M7.1, M7.3) on today's city: USGS ShakeMap Atlas shaking × population × buildings × road access for the whole 72 h, drones on reconnaissance, team assignment and simulation as for the real areas. No damage is estimated from fragility curves: the building stock is not known.
- **Wildfire, Ölüdeniz** – a synthetic fire above Ölüdeniz with a south-west wind. It spreads over burnable land (ESA WorldCover) as a wind-driven ellipse whose rate (0.75 km/h head rate) and shape were calibrated on the observed spread of the four 2021 Muğla fires; the same priority and aircraft tasking then run on it. No slope, moisture, night slowdown or suppression: an upper bound for drill use.

Method and calibration numbers: [docs/decisions.md](docs/decisions.md) (D-023).

## Data and licences

- Code: AGPL-3.0.
- Trained model weights: CC BY-NC-SA 4.0 (trained on xBD, CC BY-NC-SA 4.0). The burned-area model is trained on CEMS Wildfire (CC BY 4.0).
- Demo data package: derived from Maxar Open Data (CC BY-NC 4.0), Microsoft Building Footprints (ODbL), Copernicus EMS (© European Union), USGS ShakeMap (public domain), Meta HRSL (CC BY 4.0) and OpenStreetMap (ODbL); non-commercial use only. Wildfire layers add EFFIS burnt areas (JRC, CC BY 4.0), NASA FIRMS active fire data (NASA open data, acknowledgement requested) and Copernicus Sentinel-2 data 2021 (free, full and open). Scenario layers add the USGS ShakeMap Atlas (public domain) and ESA WorldCover 2021 (© ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, CC BY 4.0).

## Limitations

- EMS labels are conservative and mostly block-level; Turkish validation therefore compares at the EMS polygon level.
- The ShakeMap used is the latest revision, not the version available on the day.
- Footprint dates are not known exactly; collapsed buildings may be missing from some sources.
- Planning ignores shifts, equipment and road damage not visible in the data.
- This is a research prototype, not an operational system.
