# Data Sources

All data used in this project is free and openly licensed. Raw data is not stored in the repository; download/inventory scripts are in `scripts/`. Access verified on 2026-12-18.

| Need | Source | License | Access | Size | Status |
|---|---|---|---|---|---|
| Damage model training | xBD (xView2), Gupta et al. 2019 – Hugging Face mirror [`kshitijrajsharma/xview2-xbd`](https://huggingface.co/datasets/kshitijrajsharma/xview2-xbd) (from `EVER-Z/torchange_xView2`); official: https://xview2.org | CC BY-NC-SA 4.0 | Parquet over HTTPS, no account | train 8.5 GB, test 2.8 GB (hold 2.8, tier3 10.1 not used) | Downloaded train + test (23 parquet files), SHA-256 verified against the mirror's LFS hashes; image pairs train 2,799 / test 933 = official counts |
| Turkey imagery | Maxar Open Data – `Kahramanmaras-turkey-earthquake-23`, STAC: `https://maxar-opendata.s3.amazonaws.com/events/Kahramanmaras-turkey-earthquake-23/collection.json` | CC BY-NC 4.0 | STAC + Cloud-Optimized GeoTIFF (windowed HTTP reads) | 76 acquisitions, 2,115 tiles; only windows over study areas are read | Verified (`scripts/maxar_inventory.py`) |
| Turkey validation labels | Copernicus EMS Rapid Mapping EMSR648 grading vector packages: `https://cems-mapping-website.s3.eu-west-1.amazonaws.com/static/activations/EMSR648/` | Copernicus EMS products, free use with attribution ("© European Union, Copernicus Emergency Management Service") | Zip (shapefile/GeoJSON) | 36 packages, 88 MB | Verified (`scripts/ems_inventory.py`) |
| Shaking intensity | USGS ShakeMap, events `us6000jllz` (Mw 7.8) and `us6000jlqa` (Mw 7.5) | Public domain (USGS) | `raster.zip` (MMI/PGA/PGV grids) | 29 MB | Verified |
| Population | Meta High Resolution Settlement Layer (HRSL) v1.5, 30 m: `s3://dataforgood-fb-data/hrsl-cogs/hrsl_general/v1.5/cog_globallat_30_lon_30_general-v1.5.3.tif` | CC BY 4.0 | COG, windowed reads | Only study-area windows | Verified |
| Building footprints | Microsoft Global ML Building Footprints (Turkey, `dataset-links.csv` quadkeys) – used for inference (D-010); OpenStreetMap via Geofabrik extract `turkey-latest.osm.pbf` (2026-12-19, MD5-verified) for comparison | ODbL / ODbL | CSV.gz (GeoJSON lines) per quadkey; PBF read with GDAL OSM driver | MS: few MB per area; OSM: 657 MB | Verified |
| Road network | OpenStreetMap via OSMnx | ODbL | Overpass API | Small per area | Verified |
| Panel basemap | OpenFreeMap, style `https://tiles.openfreemap.org/styles/dark` (OpenMapTiles schema, OpenStreetMap data) | OSM data ODbL; attribution "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" shown on the map | Vector tiles over HTTPS, no key or account | Streamed at view time | Verified; free public instance without service guarantee |
| Panel fonts | Host Grotesk, Atkinson Hyperlegible Mono via Fontsource (bundled, no external request) | SIL Open Font License 1.1 | npm packages | ~100 kB per weight | Bundled |

## Notes and limitations
- **EMS grading classes:** No visible damage / Possibly damaged / Damaged / Destroyed. The first products under-report damage; later monitoring products (MONIT01/02) contain substantially more damaged buildings, so the latest product per AOI is used. EMS `builtUpA` polygons are mostly building blocks rather than single buildings (damaged structures are usually separate, smaller polygons), so validation is done per EMS polygon (D-012). Labels remain conservative.
- **ShakeMap:** The available version is the latest revision, not the real-time version issued at the time of the event.
- **Building footprints:** Pre-event OSM is nearly empty in the study towns (most buildings were mapped after the event) and current OSM lacks many collapsed buildings; Microsoft footprints retain them and are used (D-010).
- **Maxar tiles:** 42 tiles (2.16 GB) downloaded for the four areas: per quadkey the latest pre-event and the earliest post-event acquisition (`scripts/maxar_select.py`, `data/raw/maxar/selection.csv`).
- **WorldPop:** The WorldPop file server (`data.worldpop.org`) was not reachable (TLS handshake stalls); HRSL is used instead.
