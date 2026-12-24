"""Olay kayıtları: SQLite'ta yalnız eklenen bir günlük. Kayıt silinmez ve değiştirilmez; durum günlükten okunur.

Kişi adı tutulmaz: yalnız görev (ör. "Nöbetçi görevli") ve kimliğin doğrulanmadığı bilgisi yazılır.
Dosya yolu SAAT72_DB ile değişir. Giriş ve yetki yoktur: sunucu yalnız yerel adresten açılmalıdır.
"""

from __future__ import annotations

import json
import os
import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from saat72.api import weather

DB = Path(os.environ.get("SAAT72_DB", Path(__file__).resolve().parents[3] / "data/pilot/kayitlar.db"))
BBOX = (27.0, 36.2, 30.0, 37.7)                    # Muğla ve çevresi
SCHEMA = """
CREATE TABLE IF NOT EXISTS incident (
  id INTEGER PRIMARY KEY, hazard TEXT NOT NULL, mode TEXT NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL,
  started_at TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS log (
  id INTEGER PRIMARY KEY, incident_id INTEGER NOT NULL REFERENCES incident(id), at TEXT NOT NULL,
  role TEXT NOT NULL, identity_verified INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS log_incident ON log(incident_id, id);
CREATE TRIGGER IF NOT EXISTS log_no_update BEFORE UPDATE ON log BEGIN SELECT RAISE(ABORT, 'log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS log_no_delete BEFORE DELETE ON log BEGIN SELECT RAISE(ABORT, 'log is append-only'); END;
"""
Role = Literal["Nöbetçi görevli", "Zabıta", "Fen İşleri", "Ulaşım", "Basın", "Muhtar"]
# İşi yapacak birim ya da kurum: belediye görevlendirir, dış kurumdan yalnız istenir
Owner = Literal["Nöbetçi görevli", "Zabıta", "Fen İşleri", "Ulaşım", "Sosyal Hizmetler", "Veteriner İşleri", "Basın", "Muhtar",
                "Büyükşehir İtfaiyesi", "Orman idaresi", "112 Sağlık", "Emniyet veya Jandarma", "Sahil Güvenlik", "AFAD", "Elektrik dağıtım"]
Id = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_-]{1,40}$")]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
router = APIRouter(prefix="/api/incidents", tags=["incidents"])


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Wind(_In):
    """Elle girilen rüzgâr: geldiği yön (derece) ve hız. Tahmin değerini istemci değil sunucu yazar."""
    from_deg: Annotated[float, Field(ge=0, lt=360)]
    kmh: Annotated[float, Field(ge=0, le=200)]
    source: Literal["manual"] = "manual"


class NewIncident(_In):
    hazard: Literal["wildfire"] = "wildfire"
    mode: Literal["drill"]                         # gerçek olay, giriş ve yetki eklenene kadar kapalı
    lon: Annotated[float, Field(ge=BBOX[0], le=BBOX[2])]
    lat: Annotated[float, Field(ge=BBOX[1], le=BBOX[3])]
    started_at: AwareDatetime
    wind: Wind | Literal["forecast"] | None = None   # bilinmiyorsa boş kalır, uydurulmaz
    role: Role = "Nöbetçi görevli"

    @field_validator("started_at")
    @classmethod
    def _not_future(cls, v: datetime) -> datetime:
        if v > datetime.now(UTC) + timedelta(minutes=5):
            raise ValueError("start time is in the future")
        return v


class PlanItem(_In):
    id: Id
    title: Text
    who: Owner
    state: Literal["ok", "off"]
    edited: bool = False


Point = tuple[Annotated[float, Field(ge=BBOX[0], le=BBOX[2])], Annotated[float, Field(ge=BBOX[1], le=BBOX[3])]]


class Road(_In):
    """Kapatılan ya da yeniden açılan yol noktası. Aynı `id` ile gelen son kayıt geçerlidir."""
    id: Annotated[str, StringConstraints(pattern=r"^[a-z0-9-]{1,40}$")]
    at: Point
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None   # haritada adı yoksa boş
    closed: bool


class Unit(_In):
    """Görevlendirilen ya da dış kurumdan istenen ekip/araç. Aynı `id` ile gelen son kayıt geçerlidir."""
    id: Id
    type: Id                                       # araç türü (web/src/pilot/units.ts)
    owner: Owner
    count: Annotated[int, Field(ge=1, le=99)]
    place: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    task: Id | None = None                         # hangi görev için
    state: Literal["asked", "ready", "enroute", "onscene", "done", "cancelled"]


class Progress(_In):
    """Onaylı plandaki görevin durumu."""
    id: Id
    state: Literal["todo", "doing", "done"]


def _crosses(ring: list[Point]) -> bool:
    """Sınır kendini kesiyor mu? Komşu olmayan kenar çiftleri denenir (en çok 200 köşe)."""
    side = lambda a, b, c: (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    n = len(ring)
    e = [(ring[i], ring[(i + 1) % n]) for i in range(n)]
    return any(side(a, b, c) * side(a, b, d) < 0 and side(c, d, a) * side(c, d, b) < 0
               for i, (a, b) in enumerate(e) for j, (c, d) in enumerate(e) if j > i + 1 and (i, j) != (0, n - 1))


class NewEntry(_In):
    """Günlüğe eklenebilen kayıtlar: rüzgâr, yangın sınırı, yol kapatma/açma, plan onayı, ekip/araç, görev durumu, kapatma."""
    kind: Literal["wind", "perimeter", "road", "plan", "unit", "task", "close"]
    role: Role = "Nöbetçi görevli"
    wind: Wind | Literal["forecast"] | None = None
    ring: Annotated[list[Point], Field(min_length=3, max_length=200)] | None = None
    road: Road | None = None
    unit: Unit | None = None
    task: Progress | None = None
    items: Annotated[list[PlanItem], Field(max_length=30)] | None = None

    @model_validator(mode="after")
    def _payload(self) -> NewEntry:
        if self.kind == "plan" and not any(i.state == "ok" for i in self.items or []):
            raise ValueError("a plan needs at least one approved task")
        if self.kind in ("road", "unit", "task") and getattr(self, self.kind) is None:
            raise ValueError(f"{self.kind} is missing")
        if self.kind == "perimeter" and self.ring and _crosses(self.ring):
            raise ValueError("perimeter crosses itself")
        return self


@contextmanager
def _db() -> Iterator[sqlite3.Connection]:
    DB.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(DB, timeout=10)) as con:
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys = ON")
        con.executescript(SCHEMA)
        with con:                                  # hata olursa işlem geri alınır
            yield con


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _add(con: sqlite3.Connection, iid: int, role: str, kind: str, data: dict) -> None:
    con.execute("INSERT INTO log(incident_id, at, role, kind, data) VALUES (?,?,?,?,?)",
                (iid, _now(), role, kind, json.dumps(data, ensure_ascii=False)))


def _read(con: sqlite3.Connection, iid: int) -> dict:
    row = con.execute("SELECT * FROM incident WHERE id = ?", (iid,)).fetchone()
    if row is None:
        raise HTTPException(404, "unknown incident")
    log = [{"at": r["at"], "role": r["role"], "identity_verified": bool(r["identity_verified"]), "kind": r["kind"],
            **json.loads(r["data"])} for r in con.execute("SELECT * FROM log WHERE incident_id = ? ORDER BY id", (iid,))]
    last = lambda *kinds: next((e for e in reversed(log) if e["kind"] in kinds), None)
    roads = {e["road"]["id"]: e["road"] for e in log if e["kind"] == "road"}
    newest = lambda kind: {e[kind]["id"]: {**e[kind], "at": e["at"]} for e in log if e["kind"] == kind}
    return {**dict(row), "wind": last("open", "wind")["wind"], "ring": (last("perimeter") or {}).get("ring"),
            "roads": [r for r in roads.values() if r["closed"]], "plan": last("plan"), "units": list(newest("unit").values()),
            "progress": newest("task"), "closed": last("close") is not None, "log": log}


def _wind_of(w: Wind | str | None, lon: float, lat: float) -> dict | None:
    """Tahmin istendiyse değeri sunucu alır: günlükte "tahmin" yazan değer gerçekten kaynaktan gelmiştir."""
    if w != "forecast":
        return w.model_dump() if w else None
    try:
        f = weather.forecast(lon, lat)
    except weather.WeatherError as e:
        raise HTTPException(503, "weather forecast unavailable") from e
    return {**f["now"], "source": "forecast", "provider": f["provider"]}


@router.get("")
def list_incidents() -> list[dict]:
    with _db() as con:
        return [_read(con, r["id"]) for r in con.execute("SELECT id FROM incident ORDER BY id DESC LIMIT 50").fetchall()]


@router.get("/{iid}")
def get_incident(iid: int) -> dict:
    with _db() as con:
        return _read(con, iid)


@router.post("", status_code=201)
def open_incident(body: NewIncident) -> dict:
    wind = _wind_of(body.wind, body.lon, body.lat)
    with _db() as con:
        iid = con.execute("INSERT INTO incident(hazard, mode, lon, lat, started_at, created_at) VALUES (?,?,?,?,?,?)",
                          (body.hazard, body.mode, body.lon, body.lat, body.started_at.astimezone(UTC).isoformat(timespec="seconds"),
                           _now())).lastrowid
        _add(con, iid, body.role, "open", {"wind": wind})
        return _read(con, iid)


@router.post("/{iid}/log", status_code=201)
def add_entry(iid: int, body: NewEntry) -> dict:
    wind = None
    if body.kind == "wind":                        # ağ isteği veritabanı kilidi alınmadan yapılır
        i = get_incident(iid)
        wind = _wind_of(body.wind, i["lon"], i["lat"])
    with _db() as con:
        con.execute("BEGIN IMMEDIATE")             # aynı anda iki masadan yazılırsa kapanmış olaya kayıt düşmesin
        now = _read(con, iid)
        if now["closed"]:
            raise HTTPException(409, "incident is closed")
        if body.task and body.task.id not in {i["id"] for i in (now["plan"] or {}).get("items", []) if i["state"] == "ok"}:
            raise HTTPException(409, "task is not in the approved plan")
        data = {"wind": {"wind": wind}, "close": {}, "perimeter": {"ring": body.ring},
                "road": {"road": body.road.model_dump() if body.road else None},
                "plan": {"items": [i.model_dump() for i in body.items or []]},
                "unit": {"unit": body.unit.model_dump() if body.unit else None}, "task": {"task": body.task.model_dump() if body.task else None}}[body.kind]
        _add(con, iid, body.role, body.kind, data)
        return _read(con, iid)
