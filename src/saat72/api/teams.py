"""Belediyenin kayıtlı ekip ve araçları. İlk açılışta "örnek" etiketli bir liste gelir; gerçek envanter açık veri değildir.

Kişi adı, telefon ve plaka tutulmaz. Kaldırılan ekip silinmez, kaldırıldığı an işaretlenir: eski olay kayıtları bozulmaz.
"""

from __future__ import annotations

import sqlite3
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import Field, StringConstraints

from saat72.api.incidents import BBOX, _db, _In, _now, busy_team

SCHEMA = """CREATE TABLE IF NOT EXISTS team (id INTEGER PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, place TEXT NOT NULL,
  lon REAL NOT NULL, lat REAL NOT NULL, example INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, removed_at TEXT)"""
MAX = 200
# Belediyenin kendi görevlendirebildiği türler (web/src/pilot/units.ts)
Kind = Literal["tanker", "pump", "loader", "bus", "access", "supply", "patrol", "speaker", "animal"]
_CENTRE, _KARACULHA, _OLUDENIZ, _GOCEK = (("Cumhuriyet", 29.11207, 36.62212), ("Karaçulha", 29.20774, 36.65855),
                                          ("Ölüdeniz", 29.14025, 36.57089), ("Göcek", 28.94229, 36.75371))
EXAMPLES = [("patrol", "Zabıta 1", _CENTRE), ("patrol", "Zabıta 2", _CENTRE), ("patrol", "Zabıta 3", _OLUDENIZ), ("patrol", "Zabıta 4", _GOCEK),
            ("speaker", "Anons aracı 1", _CENTRE), ("tanker", "Su tankeri 1", _KARACULHA), ("tanker", "Su tankeri 2", _KARACULHA),
            ("tanker", "Su tankeri 3", _OLUDENIZ), ("pump", "Motopomp 1", _KARACULHA), ("pump", "Vidanjör 1", _CENTRE),
            ("loader", "Kepçe 1", _KARACULHA), ("loader", "Kepçe 2", _OLUDENIZ), ("loader", "Kamyon 1", _KARACULHA),
            ("bus", "Otobüs 1", _CENTRE), ("bus", "Otobüs 2", _CENTRE), ("bus", "Otobüs 3", _KARACULHA),
            ("access", "Hasta taşıma aracı 1", _CENTRE), ("supply", "Yemek ve su ekibi 1", _CENTRE), ("animal", "Hayvan taşıma aracı 1", _KARACULHA)]
router = APIRouter(prefix="/api/teams", tags=["teams"])


class NewTeam(_In):
    type: Kind
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    place: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    lon: Annotated[float, Field(ge=BBOX[0], le=BBOX[2])]
    lat: Annotated[float, Field(ge=BBOX[1], le=BBOX[3])]


def _ready(con: sqlite3.Connection) -> None:
    """Tablo hiç kullanılmadıysa örnekler eklenir; hepsi kaldırılınca geri gelmez."""
    con.execute(SCHEMA)
    con.execute("BEGIN IMMEDIATE")                 # iki ekran aynı anda açılırsa örnekler iki kez eklenmesin
    if con.execute("SELECT 1 FROM team LIMIT 1").fetchone() is None:
        con.executemany("INSERT INTO team(type, name, place, lon, lat, example, created_at) VALUES (?,?,?,?,?,1,?)",
                        [(t, n, *at, _now()) for t, n, at in EXAMPLES])


def _list(con: sqlite3.Connection) -> list[dict]:
    return [{**dict(r), "example": bool(r["example"])} for r in con.execute(
        "SELECT id, type, name, place, lon, lat, example FROM team WHERE removed_at IS NULL ORDER BY id")]


def _free_name(con: sqlite3.Connection, name: str, own: int | None = None) -> None:
    if name.casefold() in {t["name"].casefold() for t in _list(con) if t["id"] != own}:
        raise HTTPException(409, "name already used")


@router.get("")
def list_teams() -> list[dict]:
    with _db() as con:
        _ready(con)
        return _list(con)


@router.post("", status_code=201)
def add_team(body: NewTeam) -> list[dict]:
    with _db() as con:
        _ready(con)
        if len(_list(con)) >= MAX:
            raise HTTPException(409, "too many teams")
        _free_name(con, body.name)
        con.execute("INSERT INTO team(type, name, place, lon, lat, created_at) VALUES (?,?,?,?,?,?)",
                    (body.type, body.name, body.place, body.lon, body.lat, _now()))
        return _list(con)


@router.put("/{tid}")
def change_team(tid: int, body: NewTeam) -> list[dict]:
    """Düzeltilen ekip artık örnek sayılmaz."""
    with _db() as con:
        _ready(con)
        _free_name(con, body.name, tid)
        if not con.execute("UPDATE team SET type = ?, name = ?, place = ?, lon = ?, lat = ?, example = 0 WHERE id = ? AND removed_at IS NULL",
                           (body.type, body.name, body.place, body.lon, body.lat, tid)).rowcount:
            raise HTTPException(404, "unknown team")
        return _list(con)


@router.delete("/examples")
def remove_examples() -> list[dict]:
    """Boştaki bütün örnekleri kaldırır; görevde olan kalır."""
    with _db() as con:
        _ready(con)
        ids = [t["id"] for t in _list(con) if t["example"] and not busy_team(con, t["id"])]
        con.executemany("UPDATE team SET removed_at = ? WHERE id = ?", [(_now(), i) for i in ids])
        return _list(con)


@router.delete("/{tid}")
def remove_team(tid: int) -> list[dict]:
    with _db() as con:
        _ready(con)
        if busy_team(con, tid):
            raise HTTPException(409, "team is on duty")
        if not con.execute("UPDATE team SET removed_at = ? WHERE id = ? AND removed_at IS NULL", (_now(), tid)).rowcount:
            raise HTTPException(404, "unknown team")
        return _list(con)
