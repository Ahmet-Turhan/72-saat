"""Hazırlık ekranındaki eksiklerin durumu: açık, planlandı, bitti. Eksikler veriden hesaplanır, burada yalnız ne yapıldığı tutulur."""

from __future__ import annotations

import sqlite3
from typing import Annotated, Literal

from fastapi import APIRouter
from pydantic import StringConstraints

from saat72.api.incidents import Note, _db, _In, _now

SCHEMA = "CREATE TABLE IF NOT EXISTS gap (key TEXT PRIMARY KEY, state TEXT NOT NULL, note TEXT, at TEXT NOT NULL)"
router = APIRouter(prefix="/api/gaps", tags=["gaps"])


class Gap(_In):
    key: Annotated[str, StringConstraints(pattern=r"^[a-z0-9-]{1,40}$")]
    state: Literal["open", "plan", "done"]
    note: Note | None = None


def _list(con: sqlite3.Connection) -> list[dict]:
    con.execute(SCHEMA)
    return [dict(r) for r in con.execute("SELECT * FROM gap ORDER BY key")]


@router.get("")
def list_gaps() -> list[dict]:
    with _db() as con:
        return _list(con)


@router.put("")
def set_gap(body: Gap) -> list[dict]:
    with _db() as con:
        con.execute(SCHEMA)
        con.execute("INSERT INTO gap(key, state, note, at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET state = excluded.state, note = excluded.note, at = excluded.at",
                    (body.key, body.state, body.note, _now()))
        return _list(con)
