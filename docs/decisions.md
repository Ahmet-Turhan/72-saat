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
