# Resource planning and simulation – results

Method: `docs/decisions.md` D-017 – D-019. Configuration: `configs/resources.toml`. 50 paired replications per area
(same random seeds for both methods), T+0 = 2023-02-06 01:17 UTC, horizon T+72 h. Drones from T+3 h, teams from T+4 h.
Outputs: `data/processed/plan/<area>_{sorties,cells,launch_points}.geojson`, `reports/simulation_runs.csv`,
`reports/simulation_summary.csv`, `reports/planning_timing.json`.

| Area | Cells | Drones / launch points / teams | Damage layer from |
|---|---|---|---|
| Islahiye | 197 | 2 / 1 / 3 | T+31.2 h |
| Antakya | 1,269 | 4 / 2 / 6 | T+55.8 h |
| Osmaniye | 552 | 3 / 2 / 4 | T+55.8 h |
| Kahramanmaraş | 915 | 4 / 2 / 5 | T+55.7 h |

## Observation of cells weighted by priority × uncertainty

Mean time to first observation (drone or team), and share of the weight observed by T+6 h / T+12 h. Mean over 50 replications.

| Area | Grid scan + nearest cell | Optimised | Difference (5–95 %) | Optimised better in |
|---|---|---|---|---|
| Islahiye | 6.7 h · 35 % / 99 % | 5.7 h · 60 % / 99 % | −1.0 h (−1.8 … −0.6) | 96 % of runs |
| Antakya | 14.7 h · 17 % / 41 % | 11.2 h · 26 % / 61 % | −3.5 h (−4.7 … −1.9) | 100 % |
| Osmaniye | 9.7 h · 24 % / 75 % | 7.9 h · 39 % / 84 % | −1.8 h (−3.5 … −0.1) | 96 % |
| Kahramanmaraş | 11.2 h · 16 % / 58 % | 9.1 h · 30 % / 75 % | −2.1 h (−3.4 … −0.7) | 100 % |

## Ground teams weighted by priority

Mean time to team arrival (unvisited cells count as 72 h), and share of priority reached by T+72 h.

| Area | Nearest cell | Optimised | Difference (5–95 %) |
|---|---|---|---|
| Islahiye | 51.9 h · 55 % | 46.5 h · 69 % | −5.4 h (−7.0 … −4.0) |
| Antakya | 66.8 h · 15 % | 64.4 h · 21 % | −2.4 h (−2.6 … −2.1) |
| Osmaniye | 66.3 h · 16 % | 63.4 h · 23 % | −2.9 h (−3.3 … −2.3) |
| Kahramanmaraş | 67.3 h · 13 % | 64.5 h · 21 % | −2.8 h (−3.2 … −2.4) |

With 3–6 teams and 1–8 h of search per cell, teams reach only a fraction of the area in 72 h; the team metric is dominated by unreached cells. The value-per-time rule also favours cells with shorter search time.

## Constraints and run time
- Battery: 0 sorties exceeded the perturbed endurance in 400 simulated runs; planned sorties stay within 75 % of the published endurance (unit tests check both).
- Each cell is assigned to at most one team and appears at most once in a drone plan (unit tests).
- Failures: 0.6–3.3 drone failures per run (2 % per sortie); their cells are re-queued.
- Planning time: each OR-Tools call uses its 20 s limit (250 cells); the first sorties are available after 20 s. A full pre-imagery plan takes 1 (Islahiye) to 6 (Antakya, ≈ 2 min) calls; the post-damage replan is a single call. Road travel matrices: 0.1–5.7 s. One 72 h simulation: 0.4–0.9 s.

## Limitations
- Drone parameters partly assumed (D-017); no airspace, night, weather limits beyond the perturbations, or landing site checks.
- Launch points are road nodes chosen by weighted k-means, not verified open spaces.
- The post-damage drone plan is computed once from the unperturbed run; within a replication, skipped and cut-short cells are handled by re-queueing, not by re-optimising.
- Damage detected by drones is not simulated: a drone observation only raises the cell's value for teams.
- Team logistics (shifts, equipment, rest) are out of scope; search time is a simple function of expected damaged buildings.
- The weights of both metrics come from the same priority layer that the optimised method uses, which favours it by construction; the baseline ignores priority entirely.
