"""Muğla afet masasının API'si: harita, olay kayıtları, yol ve hava bilgisi; derlenmiş arayüzü de sunar.

Çalıştırma: uv run uvicorn saat72.api.app:app --port 8000
"""

from __future__ import annotations

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from threading import Thread

from fastapi import FastAPI, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from saat72.api import (
    assembly,
    basemap,
    depts,
    gaps,
    incidents,
    phones,
    quake,
    roads,
    saved,
    search,
    supply,
    weather,
)

ROOT = Path(__file__).resolve().parents[3]
WEB = Path(os.environ.get("SAAT72_WEB_DIST", ROOT / "web/dist"))
phones.WEB = WEB


@asynccontextmanager
async def _start(_: FastAPI) -> AsyncIterator[None]:
    Thread(target=supply.warm_up, daemon=True).start()
    yield


app = FastAPI(title="72 saat – decision support API", version="0.1.0", lifespan=_start)
app.add_middleware(GZipMiddleware, minimum_size=1024)
for module in (basemap, incidents, weather, search, saved, roads, supply, quake, assembly, depts, gaps, phones):
    app.include_router(module.router)


@app.get("/api/health")
def health() -> dict:
    return {"ok": basemap.FILE.exists()}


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
