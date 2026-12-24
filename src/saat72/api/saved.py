"""Kayıtlı yerler: operatörün adlandırdığı harita konumları. Kaldırılan yer silinmez, kaldırıldığı an işaretlenir."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import Field, StringConstraints

from saat72.api.incidents import BBOX, _db, _In, _now

SCHEMA = """CREATE TABLE IF NOT EXISTS saved_place (id INTEGER PRIMARY KEY, name TEXT NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL,
  zoom REAL NOT NULL, created_at TEXT NOT NULL, removed_at TEXT)"""
MAX = 30
router = APIRouter(prefix="/api/places", tags=["places"])


class NewPlace(_In):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    lon: Annotated[float, Field(ge=BBOX[0], le=BBOX[2])]
    lat: Annotated[float, Field(ge=BBOX[1], le=BBOX[3])]
    zoom: Annotated[float, Field(ge=4, le=20)] = 14


def _list(con) -> list[dict]:
    return [dict(r) for r in con.execute("SELECT id, name, lon, lat, zoom FROM saved_place WHERE removed_at IS NULL ORDER BY id")]


@router.get("")
def list_places() -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        return _list(con)


@router.post("", status_code=201)
def add_place(body: NewPlace) -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        con.execute("BEGIN IMMEDIATE")
        now = _list(con)
        if len(now) >= MAX:
            raise HTTPException(409, "too many saved places")
        if body.name.casefold() in {p["name"].casefold() for p in now}:
            raise HTTPException(409, "name already used")
        con.execute("INSERT INTO saved_place(name, lon, lat, zoom, created_at) VALUES (?,?,?,?,?)", (body.name, body.lon, body.lat, body.zoom, _now()))
        return _list(con)


@router.delete("/{pid}")
def remove_place(pid: int) -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        if not con.execute("UPDATE saved_place SET removed_at = ? WHERE id = ? AND removed_at IS NULL", (_now(), pid)).rowcount:
            raise HTTPException(404, "unknown place")
        return _list(con)
