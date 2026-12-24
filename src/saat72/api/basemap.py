"""İnternetsiz altlık harita: yol, su, yükseklik ve Fethiye ayrıntı karoları tek SQLite dosyasından (scripts/build_basemap.py)."""

from __future__ import annotations

import os
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Response

ROOT = Path(__file__).resolve().parents[3]
FILE = Path(os.environ.get("SAAT72_PANEL_DATA", ROOT / "data/panel")) / "altlik.db"
_MVT = {"Content-Type": "application/x-protobuf", "Content-Encoding": "gzip"}
HEADERS = {"vector": _MVT, "detail": _MVT, "dem": {"Content-Type": "image/webp"}, "land": {"Content-Type": "image/png"}}
router = APIRouter(prefix="/api/map", tags=["map"])


@router.get("/{layer}/{z}/{x}/{y}")
def tile(layer: Literal["vector", "detail", "dem", "land"], z: int, x: int, y: int) -> Response:
    if not FILE.exists():
        raise HTTPException(503, "offline map missing: run scripts/demo_data.py get")
    if not 0 <= z <= 24 or not (0 <= x < 2 ** z and 0 <= y < 2 ** z):
        raise HTTPException(404)
    # salt okunur açılır; dosya değişmediği için kilit dosyası gerekmez (salt okunur bağlı klasörde de çalışır)
    with closing(sqlite3.connect(f"{FILE.resolve().as_uri()}?mode=ro&immutable=1", uri=True)) as db:
        row = db.execute("SELECT data FROM tile WHERE layer = ? AND z = ? AND x = ? AND y = ?", (layer, z, x, y)).fetchone()
    if row is None:
        return Response(status_code=204)                       # veri alanı içinde boş karo
    return Response(row[0], headers={**HEADERS[layer], "Cache-Control": "public, max-age=3600"})
