"""Belediye birimlerinin bildirdiği durum: hazır ekip, personel, araç ve malzeme, ne zaman çıkabilecekleri, eksikleri.

Birim bildirmediyse boş kalır: müdürlük başına sayı açık veri değildir. Kişi adı ve telefon tutulmaz.
Hangi ekibin gideceğini masa değil birimin koordinatörü seçer.
"""

from __future__ import annotations

import json
import sqlite3
from typing import Annotated, Literal

from fastapi import APIRouter
from pydantic import Field, StringConstraints

from saat72.api.incidents import DEPTS, Dept, Leave, Note, _db, _In, _now

SCHEMA = "CREATE TABLE IF NOT EXISTS dept (name TEXT PRIMARY KEY, ready INTEGER, note TEXT, at TEXT NOT NULL, more TEXT)"
EMPTY = {"staff": None, "leave": None, "base": None, "stock": {}, "lacks": []}
router = APIRouter(prefix="/api/depts", tags=["depts"])


class Ready(_In):
    """Yazılmayan alan olduğu gibi kalır; boş yazılan alan "bilinmiyor" olur."""
    name: Dept
    ready: Annotated[int, Field(ge=0, le=99)] | None = None
    staff: Annotated[int, Field(ge=0, le=999)] | None = None   # görev başındaki kişi sayısı
    leave: Leave | None = None                     # ekipler ne zaman çıkabilir (birimin kendi sözü)
    base: Note | None = None                       # ekiplerin beklediği yer
    stock: Annotated[dict[Annotated[str, StringConstraints(pattern=r"^[a-z]{2,20}$")], Annotated[int, Field(ge=0, le=9999)]], Field(max_length=10, default_factory=dict)]
    lacks: Annotated[list[Literal["staff", "vehicle", "fuel", "gear", "comms", "rest"]], Field(max_length=6, default_factory=list)]
    note: Note | None = None


def _list(con: sqlite3.Connection) -> list[dict]:
    con.execute(SCHEMA)
    if "more" not in {c["name"] for c in con.execute("PRAGMA table_info(dept)")}:   # eski kayıt dosyası
        con.execute("ALTER TABLE dept ADD COLUMN more TEXT")
    had = {r["name"]: dict(r) for r in con.execute("SELECT * FROM dept")}
    blank = lambda n: {"name": n, "ready": None, "note": None, "at": None, "more": None}
    return [{**{k: v for k, v in d.items() if k != "more"}, **EMPTY, **json.loads(d["more"] or "{}")} for d in (had.get(n) or blank(n) for n in DEPTS)]


@router.get("")
def list_depts() -> list[dict]:
    with _db() as con:
        return _list(con)


@router.put("")
def set_ready(body: Ready) -> list[dict]:
    with _db() as con:
        con.execute("BEGIN IMMEDIATE")             # masa ile birim aynı anda yazarsa birbirinin alanını silmesin
        now = next(d for d in _list(con) if d["name"] == body.name) | body.model_dump(include=body.model_fields_set)
        con.execute("INSERT INTO dept(name, ready, note, at, more) VALUES (?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET ready = excluded.ready, note = excluded.note, at = excluded.at, more = excluded.more",
                    (body.name, now["ready"], now["note"], _now(), json.dumps({k: now[k] for k in EMPTY}, ensure_ascii=False)))
        return _list(con)
