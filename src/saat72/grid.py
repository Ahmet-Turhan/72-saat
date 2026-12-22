"""Global olarak hizalı kare hücre ızgarası (deprem ve yangın ortak)."""

from __future__ import annotations

import geopandas as gpd
import numpy as np
import shapely


def make_grid(poly, cell: float, crs: str) -> gpd.GeoDataFrame:
    """Global olarak hizalı (cell'in katları) kare ızgara; AOI ile kesişen hücreler."""
    x0, y0, x1, y1 = poly.bounds
    ix = np.arange(np.floor(x0 / cell), np.ceil(x1 / cell)).astype(int)
    iy = np.arange(np.floor(y0 / cell), np.ceil(y1 / cell)).astype(int)
    gx, gy = np.meshgrid(ix, iy)
    gx, gy = gx.ravel(), gy.ravel()
    geoms = shapely.box(gx * cell, gy * cell, (gx + 1) * cell, (gy + 1) * cell)
    g = gpd.GeoDataFrame({"ix": gx, "iy": gy}, geometry=geoms, crs=crs)
    g = g[g.intersects(poly)].reset_index(drop=True)
    g["cell_id"] = g.ix.astype(str) + "_" + g.iy.astype(str)
    return g
