"""Karar paneli API'si: önceden hesaplanmış veri paketini (data/panel) ve derlenmiş arayüzü sunar.

Çalıştırma: uv run uvicorn saat72.api.app:app --port 8000
"""

from __future__ import annotations

import json
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import cache
from pathlib import Path
from threading import Thread
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from saat72.api import (
    assembly,
    basemap,
    incidents,
    quake,
    report,
    report_fire,
    roads,
    saved,
    search,
    supply,
    weather,
)

ROOT = Path(__file__).resolve().parents[3]
DATA = Path(os.environ.get("SAAT72_PANEL_DATA", ROOT / "data/panel"))
WEB = Path(os.environ.get("SAAT72_WEB_DIST", ROOT / "web/dist"))
LAYERS = {"cells", "buildings", "timeline", "simulation", "fire"}



@asynccontextmanager
async def _start(_: FastAPI) -> AsyncIterator[None]:
    Thread(target=supply.warm_up, daemon=True).start()
    yield


app = FastAPI(title="72 saat – decision support API", version="0.1.0", lifespan=_start)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.include_router(basemap.router)
app.include_router(incidents.router)
app.include_router(weather.router)
app.include_router(search.router)
app.include_router(saved.router)
app.include_router(roads.router)
app.include_router(supply.router)
app.include_router(quake.router)
app.include_router(assembly.router)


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


# genel katman adresinden önce tanımlı olmalı, yoksa "report.pdf" katman adı sanılır
@app.get("/api/areas/{name}/report.pdf")
def area_report(name: str, t: Annotated[float, Query(ge=0)], lang: Literal["tr", "en"] = "tr") -> Response:
    meta = next((a for a in _areas() if a["name"] == name), None)
    kind = {"earthquake": (report, ("cells", "buildings", "timeline", "simulation")),
            "wildfire": (report_fire, ("fire",))}.get(meta.get("hazard")) if meta else None
    if kind is None:
        raise HTTPException(404, "no report for this area")
    module, names = kind
    if t > meta["horizon_h"]:
        raise HTTPException(422, f"t must be at most {meta['horizon_h']}")
    paths = [DATA / name / f"{k}.json" for k in names]
    if not all(p.exists() for p in paths):
        raise HTTPException(404, "layer not exported")
    layers = [json.loads(p.read_text(encoding="utf-8")) for p in paths]
    pdf = module.render(module.summarize(meta, *layers, t), lang)
    return Response(pdf, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="72saat_{name}_T{t:.0f}_{lang}.pdf"'})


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
        # tarayıcı eski sayfayı saklamasın: her açılışta güncel sürümü sorar
        return FileResponse(WEB / "index.html", headers={"Cache-Control": "no-cache"})
