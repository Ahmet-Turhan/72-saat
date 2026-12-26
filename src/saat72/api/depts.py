"""Belediye birimlerinin hazır ekip sayısı. Birim bildirmediyse boş kalır: müdürlük başına ekip sayısı açık veri değildir.

Kişi adı ve telefon tutulmaz. Hangi ekibin gideceğini masa değil birimin koordinatörü seçer.
"""

from __future__ import annotations

import sqlite3
from typing import Annotated

from fastapi import APIRouter
from pydantic import Field

from saat72.api.incidents import DEPTS, Dept, Note, _db, _In, _now

SCHEMA = "CREATE TABLE IF NOT EXISTS dept (name TEXT PRIMARY KEY, ready INTEGER, note TEXT, at TEXT NOT NULL)"
router = APIRouter(prefix="/api/depts", tags=["depts"])


class Ready(_In):
    name: Dept
    ready: Annotated[int, Field(ge=0, le=99)] | None = None   # boş: bilinmiyor
    note: Note | None = None


def _list(con: sqlite3.Connection) -> list[dict]:
    con.execute(SCHEMA)
    had = {r["name"]: dict(r) for r in con.execute("SELECT * FROM dept")}
    return [had.get(n, {"name": n, "ready": None, "note": None, "at": None}) for n in DEPTS]


@router.get("")
def list_depts() -> list[dict]:
    with _db() as con:
        return _list(con)


@router.put("")
def set_ready(body: Ready) -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        con.execute("INSERT INTO dept(name, ready, note, at) VALUES (?,?,?,?) ON CONFLICT(name) DO UPDATE SET ready = excluded.ready, note = excluded.note, at = excluded.at",
                    (body.name, body.ready, body.note, _now()))
        return _list(con)
