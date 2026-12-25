"""Görevlinin eklediği toplanma alanları. Resmî Fethiye listesi ekranla gelir (scripts/build_readiness.py). Kaldırılan alan silinmez, işaretlenir."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import Field, StringConstraints

from saat72.api.incidents import BBOX, _db, _In, _now

SCHEMA = """CREATE TABLE IF NOT EXISTS assembly_point (id INTEGER PRIMARY KEY, name TEXT NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL,
  created_at TEXT NOT NULL, removed_at TEXT)"""
MAX = 1000                                          # ilde 617 alan olduğu açıklandı
router = APIRouter(prefix="/api/assembly", tags=["assembly"])


class NewArea(_In):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    lon: Annotated[float, Field(ge=BBOX[0], le=BBOX[2])]
    lat: Annotated[float, Field(ge=BBOX[1], le=BBOX[3])]


def _list(con) -> list[dict]:
    return [dict(r) for r in con.execute("SELECT id, name, lon, lat FROM assembly_point WHERE removed_at IS NULL ORDER BY id")]


@router.get("")
def list_areas() -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        return _list(con)


@router.post("", status_code=201)
def add_area(body: NewArea) -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        if len(_list(con)) >= MAX:
            raise HTTPException(409, "too many assembly areas")
        con.execute("INSERT INTO assembly_point(name, lon, lat, created_at) VALUES (?,?,?,?)", (body.name, body.lon, body.lat, _now()))
        return _list(con)


@router.delete("/{aid}")
def remove_area(aid: int) -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        if not con.execute("UPDATE assembly_point SET removed_at = ? WHERE id = ? AND removed_at IS NULL", (_now(), aid)).rowcount:
            raise HTTPException(404, "unknown assembly area")
        return _list(con)
