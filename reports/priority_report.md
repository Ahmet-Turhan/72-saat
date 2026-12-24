# Cell prioritisation – results

Study areas: Islahiye, Antakya, Osmaniye (headline) and Kahramanmaraş (hard case). Grid: 250 m cells (EPSG:32637).
Method: `docs/decisions.md` D-015, D-016. Configuration: `configs/priority.toml`.
Outputs: `data/processed/priority/<area>_cells.geojson` (all cells, components, uncertainty, drone task value),
`reports/priority_<area>_top10.csv`, `reports/priority_sensitivity.csv`, `reports/priority_vs_ems.csv`, `reports/priority_summary.json`.

## Areas

| Area | Cells (with buildings) | Buildings | Without imagery | Population (HRSL) | Damage layer from (UTC) | Mean uncertainty |
|---|---|---|---|---|---|---|
| Islahiye | 256 (197) | 5,993 | 9 | 12,343 | 2023-02-07 08:27 | 0.54 |
| Antakya | 1,480 (1,269) | 48,454 | 3,848 | 283,670 | 2023-02-08 09:02 | 0.72 |
| Osmaniye | 601 (552) | 32,038 | 4,863 | 164,518 | 2023-02-08 09:02 | 0.81 |
| Kahramanmaraş | 984 (915) | 37,317 | 14,023 | 198,920 | 2023-02-08 09:02 | 0.94 |

Buildings without imagery are Microsoft footprints in the EMS area of interest that fall outside the downloaded pre/post coverage, or crops with < 90 % valid pixels. Kahramanmaraş uncertainty is also high because only 42 of 554 blocks were reliably co-registered. The damage layer is the five-seed ensemble (D-025), whose averaged probabilities are less confident than a single model's; uncertainty is about 0.01–0.05 higher than with the earlier single model.

## Consistency with EMS damage (per cell)

Share of EMS Damaged + Destroyed structures in the top 10 % of cells (random = 0.10), and Spearman correlation with the EMS count per cell.

| Score | Islahiye | Antakya | Osmaniye | Kahramanmaraş |
|---|---|---|---|---|
| Before imagery (ShakeMap × population × buildings × access) | 0.41 / 0.60 | 0.33 / 0.28 | 0.27 / 0.10 | 0.20 / 0.25 |
| After imagery (damage × population × access) | 0.48 / 0.63 | 0.47 / 0.32 | 0.26 / 0.12 | 0.44 / 0.27 |
| Damage component alone | 0.46 / 0.62 | 0.53 / 0.35 | 0.23 / 0.27 | 0.46 / 0.30 |

- The damage layer improves the ranking where the model agrees with EMS (Antakya, Kahramanmaraş). In Osmaniye, where the damage model is weakest (binary F1 0.18), it adds little.
- The priority score is not meant to reproduce EMS: it adds population and access by design, so the damage component alone matches EMS better in some areas.
- Within a single area the ShakeMap varies little (Islahiye MMI 8.6–9.4), so the pre-imagery score is driven mainly by building density and population.

## Before vs after imagery

Top 10 overlap 0.6 / 0.1 / 0.6 / 0.4 (Islahiye / Antakya / Osmaniye / Kahramanmaraş); Kendall τ over active cells 0.87 / 0.89 / 0.90 / 0.87. The overall order is stable; the very top changes once damage is observed.

## Sensitivity (each weight × 0.5 and × 1.5)

| Layer | Area | Min top 10 overlap | Mean top 10 overlap | Min Kendall τ |
|---|---|---|---|---|
| After imagery | Islahiye | 0.8 | 0.92 | 0.95 |
| | Antakya | 0.6 | 0.87 | 0.94 |
| | Osmaniye | 0.8 | 0.90 | 0.91 |
| | Kahramanmaraş | 0.5 | 0.75 | 0.93 |
| Before imagery | Islahiye | 0.8 | 0.94 | 0.96 |
| | Antakya | 0.9 | 0.96 | 0.95 |
| | Osmaniye | 0.5 | 0.80 | 0.92 |
| | Kahramanmaraş | 0.7 | 0.80 | 0.93 |

Halving or increasing one weight by 50 % changes at most 5 of the top 10 cells (Kahramanmaraş after imagery, Osmaniye before imagery); the access weight changes at most one.

## Limitations
- HRSL population is a 2020-era residential estimate; daytime occupancy and displacement are not modelled.
- Access uses straight-line distance to the road network; travel time is computed in resource planning.
- EMS damaged roads cover only what EMS mapped; blocked roads from debris elsewhere are missing.
- Within-cell co-registration and the footprint date limitations of the damage layer carry over.
