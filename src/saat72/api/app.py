"""Karar paneli API'si: önceden hesaplanmış veri paketini (data/panel) ve derlenmiş arayüzü sunar.

Çalıştırma: uv run uvicorn saat72.api.app:app --port 8000
"""

from __future__ import annotations

import json
import os
from functools import cache
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parents[3]
DATA = Path(os.environ.get("SAAT72_PANEL_DATA", ROOT / "data/panel"))
WEB = Path(os.environ.get("SAAT72_WEB_DIST", ROOT / "web/dist"))
LAYERS = {"cells", "buildings", "timeline", "simulation", "fire"}

app = FastAPI(title="72 saat – decision support API", version="0.1.0")
app.add_middleware(GZipMiddleware, minimum_size=1024)


@cache
def _areas() -> list[dict]:
    path = DATA / "areas.json"
    if not path.exists():
        raise HTTPException(503, "panel data missing: run scripts/export_panel.py")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/health")
def health() -> dict:
    return {"ok": (DATA / "areas.json").exists()}


@app.get("/api/areas")
def list_areas() -> list[dict]:
    return _areas()


@app.get("/api/areas/{name}/{layer}")
def area_layer(name: str, layer: str) -> Response:
    # yol sadece bilinen bölge ve katman adlarından kurulur (dizin dışına çıkılamaz)
    if name not in {a["name"] for a in _areas()} or layer not in LAYERS:
        raise HTTPException(404, "unknown area or layer")
    path = DATA / name / f"{layer}.json"
    if not path.exists():
        raise HTTPException(404, "layer not exported")
    return Response(path.read_bytes(), media_type="application/json",
                    headers={"Cache-Control": "public, max-age=3600"})


if WEB.exists():  # derlenmiş arayüz (docker/demo); geliştirmede Vite kendi sunucusunu kullanır
    app.mount("/assets", StaticFiles(directory=WEB / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        if path == "api" or path.startswith("api/"):  # bilinmeyen API adresi sayfaya düşmez
            raise HTTPException(404)
        f = (WEB / path).resolve()
        if path and f.is_file() and WEB.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(WEB / "index.html")
