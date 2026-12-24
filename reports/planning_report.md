# Resource planning and simulation – results

Method: `docs/decisions.md` D-017 – D-019. Configuration: `configs/resources.toml`. 50 paired replications per area
(same random seeds for both methods; deterministic planner), T+0 = 2023-02-06 01:17 UTC, horizon T+72 h. Drones from T+3 h, teams from T+4 h.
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
| Islahiye | 6.7 h · 35 % / 99 % | 5.7 h · 60 % / 100 % | −1.0 h (−1.5 … −0.8) | 98 % of runs |
| Antakya | 14.7 h · 16 % / 41 % | 11.5 h · 25 % / 58 % | −3.2 h (−4.7 … −1.6) | 100 % |
| Osmaniye | 9.7 h · 25 % / 75 % | 8.0 h · 38 % / 84 % | −1.6 h (−3.5 … +0.0) | 94 % |
| Kahramanmaraş | 11.3 h · 16 % / 57 % | 9.2 h · 29 % / 74 % | −2.1 h (−3.1 … −1.0) | 98 % |

## Ground teams weighted by priority

Mean time to team arrival (unvisited cells count as 72 h), and share of priority reached by T+72 h.

| Area | Nearest cell | Optimised | Difference (5–95 %) |
|---|---|---|---|
| Islahiye | 53.0 h · 52 % | 47.9 h · 66 % | −5.1 h (−6.5 … −3.7) |
| Antakya | 67.2 h · 13 % | 65.0 h · 19 % | −2.2 h (−2.6 … −1.9) |
| Osmaniye | 67.0 h · 14 % | 64.0 h · 21 % | −2.9 h (−3.3 … −2.5) |
| Kahramanmaraş | 67.5 h · 13 % | 64.7 h · 21 % | −2.7 h (−3.1 … −2.4) |

With 3–6 teams and 1–8 h of search per cell, teams reach only a fraction of the area in 72 h; the team metric is dominated by unreached cells. The value-per-time rule also favours cells with shorter search time.

## Constraints and run time
- Battery: 0 sorties exceeded the perturbed endurance in 400 simulated runs; planned sorties stay within 75 % of the published endurance (unit tests check both).
- Each cell is assigned to at most one team and appears at most once in a drone plan (unit tests).
- Failures: 0.6–3.7 drone failures per run (2 % per sortie); their cells are re-queued.
- Planning time: local search stops after 300 solutions, so the same input gives the same plan (two runs of the same areas gave identical results). One call (≤ 250 cells) took 0.6–22 s on a laptop on mains power (up to 72 s in earlier runs on battery or under load); the full pre-imagery plan of Antakya (6 calls) ≈ 28 s, the post-damage replan of every area is a single call of ≈ 1 s. The 180 s time limit is a safety cap that was not reached in these four areas. Road travel matrices: up to 2.3 s. One 72 h simulation: 0.1–0.2 s.

## Limitations
- Drone parameters partly assumed (D-017); no airspace, night, weather limits beyond the perturbations, or landing site checks.
- Launch points are road nodes chosen by weighted k-means, not verified open spaces.
- The post-damage drone plan is computed once from the unperturbed run; within a replication, skipped and cut-short cells are handled by re-queueing, not by re-optimising.
- Damage detected by drones is not simulated: a drone observation only raises the cell's value for teams.
- Team logistics (shifts, equipment, rest) are out of scope; search time is a simple function of expected damaged buildings.
- The weights of both metrics come from the same priority layer that the optimised method uses, which favours it by construction; the baseline ignores priority entirely.
