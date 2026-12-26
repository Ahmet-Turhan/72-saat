"""Olay kayıtları: SQLite'ta yalnız eklenen bir günlük. Kayıt silinmez ve değiştirilmez; durum günlükten okunur.

Kişi adı tutulmaz: yalnız görev (ör. "Nöbetçi görevli") ve kimliğin doğrulanmadığı bilgisi yazılır.
Dosya yolu SAAT72_DB ile değişir. Giriş ve yetki yoktur: sunucu yalnız yerel adresten açılmalıdır.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal, get_args

from fastapi import APIRouter, HTTPException
from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from saat72.api import drill, quake, weather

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
# Belediyenin afette iş alan müdürlükleri (2025 faaliyet raporundaki şemadan): masa işi birime iletir, ekibi birim çıkarır
Dept = Literal["Zabıta", "Fen İşleri", "Makine İkmal", "Temizlik İşleri", "Park ve Bahçeler", "Sosyal Yardım İşleri", "Veteriner İşleri", "Muhtarlık İşleri", "Afet İşleri", "Basın Yayın"]
_Old = Literal["Ulaşım", "Sosyal Hizmetler", "Basın"]   # eski olayların planlarında geçen adlar
Role = Literal["Nöbetçi görevli", "Muhtar", Dept, _Old]
# İşi yapacak birim ya da kurum: belediyenin birimine iletilir, dış kurumdan yalnız istenir
Owner = Literal[Role, "Büyükşehir İtfaiyesi", "Büyükşehir Ulaşım", "MUSKİ", "DSİ", "Orman idaresi", "112 Sağlık", "Emniyet veya Jandarma", "Sahil Güvenlik", "AFAD", "Elektrik dağıtım"]
DEPTS: tuple[str, ...] = get_args(Dept)
Id = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_-]{1,40}$")]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
router = APIRouter(prefix="/api/incidents", tags=["incidents"])


def _no_number(v: str) -> str:
    """Telefon ve kimlik numarası kayda girmesin."""
    if re.search(r"(?:\d[\s().-]*){10,}", v):
        raise ValueError("phone or identity numbers are not stored")
    return v


Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300), AfterValidator(_no_number)]
Leave = Literal["now", "half", "later"]            # hemen, yarım saat içinde, daha geç: birimin kendi sözü, hesap değil


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Wind(_In):
    """Elle girilen rüzgâr: geldiği yön (derece) ve hız. Tahmin değerini istemci değil sunucu yazar."""
    from_deg: Annotated[float, Field(ge=0, lt=360)]
    kmh: Annotated[float, Field(ge=0, le=200)]
    source: Literal["manual"] = "manual"


class ManualQuake(_In):
    """Elle girilen deprem. Derinlik bilinmiyorsa boş kalır."""
    lon: Annotated[float, Field(ge=quake.BBOX[0], le=quake.BBOX[2])]
    lat: Annotated[float, Field(ge=quake.BBOX[1], le=quake.BBOX[3])]
    mag: Annotated[float, Field(ge=3, le=9)]
    depth_km: Annotated[float, Field(ge=0, le=300)] | None = None


class ListedQuake(_In):
    """Listeden seçilen deprem: değerleri sunucu kaynaktan okur."""
    event: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9-]{1,60}$")]


class NewIncident(_In):
    hazard: Literal["wildfire", "earthquake", "flood"] = "wildfire"
    mode: Literal["drill"]                         # gerçek olay, giriş ve yetki eklenene kadar kapalı
    lon: Annotated[float, Field(ge=BBOX[0], le=BBOX[2])] | None = None
    lat: Annotated[float, Field(ge=BBOX[1], le=BBOX[3])] | None = None
    started_at: AwareDatetime
    wind: Wind | Literal["forecast"] | None = None   # bilinmiyorsa boş kalır, uydurulmaz
    quake: ManualQuake | ListedQuake | None = None   # depremde boşsa büyüklük ve merkez henüz bilinmiyor
    district: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] | None = None  # deprem ve sel masası hangi ilçenin
    parent: int | None = None                      # bu olaya yol açan olay (deprem → yangın)
    role: Role = "Nöbetçi görevli"

    @field_validator("started_at")
    @classmethod
    def _not_future(cls, v: datetime) -> datetime:
        if v > datetime.now(UTC) + timedelta(minutes=5):
            raise ValueError("start time is in the future")
        return v

    @model_validator(mode="after")
    def _by_hazard(self) -> NewIncident:
        if self.hazard != "earthquake" and (self.lon is None or self.lat is None or self.quake):
            raise ValueError("this incident needs a position and no earthquake values")
        if self.hazard == "wildfire" and self.district:
            raise ValueError("a wildfire has no district")
        if self.hazard == "flood" and (self.district is None or self.wind is not None):
            raise ValueError("a flood needs a district and no wind")
        if self.hazard == "earthquake" and (self.wind is not None or (self.lon is None or self.lat is None or self.district is None if self.quake is None
                                                                     else self.lon is not None or self.lat is not None)):
            raise ValueError("an earthquake needs its own values, or a district and its position while they are unknown")
        return self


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
    """Birime iletilen iş ya da dış kurumdan istenen araç. Aynı `id` ile gelen son kayıt geçerlidir."""
    id: Id
    type: Id                                       # araç türü (web/src/pilot/units.ts)
    owner: Owner
    count: Annotated[int, Field(ge=1, le=99)]
    place: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    task: Id | None = None                         # hangi görev için
    state: Literal["asked", "ready", "enroute", "onscene", "done", "cancelled"]
    note: Note | None = None                       # masanın birime yazdığı
    reply: Note | None = None                      # birimin yanıtı: kaç ekip çıktı, neden yapamıyor
    people: Annotated[int, Field(ge=1, le=999)] | None = None   # kaç kişi çıkıyor
    gear: Note | None = None                       # yanlarındaki araç ve malzeme
    leave: Leave | None = None
    result: Literal["full", "part", "handover"] | None = None   # bitince: tamamı, bir kısmı, başka birim sürdürmeli
    team: int | None = None                        # yalnız eski kayıtlarda dolu: ekipler tek tek tutulurken yazılan numara ve ad
    name: Annotated[str, StringConstraints(max_length=40)] | None = None


class Help(_In):
    """Sahadaki ekibin masadan istediği destek. `id` işin kaydınınkidir: iş başına son istek geçerlidir."""
    id: Id
    need: Literal["people", "medical", "machine", "blocked"]
    open: bool = True                              # False: gerek kalmadı


class Progress(_In):
    """Onaylı plandaki görevin durumu."""
    id: Id
    state: Literal["todo", "doing", "done"]


class Report(_In):
    """Sahadan gelen bilgi: haritada işaretlenen yer ya da aranan yerleşimin durumu. Aynı `id` ile gelen son kayıt geçerlidir."""
    id: Id
    at: Point
    place: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    kind: Literal["collapse", "fire", "smoke", "flooded", "landslide", "trapped", "unreached", "ok"]
    open: bool = True                              # False: kaldırıldı
    count: Annotated[int, Field(ge=1, le=99)] | None = None   # kaç bina, kaç kişi; sayılmadıysa boş
    people: Literal["yes", "no", "unknown"] | None = None     # içeride insan var mı
    note: Note | None = None
    ring: Annotated[list[Point], Field(min_length=3, max_length=200)] | None = None   # haritada çizilen su alanı

    @model_validator(mode="after")
    def _area(self) -> Report:
        if self.ring and (self.kind != "flooded" or _crosses(self.ring)):
            raise ValueError("only a flooded place can have an area, and its line must not cross itself")
        return self


class Hood(_In):
    """Muhtarın yazdığı mahalle durumu: yol, su, elektrik, telefon ve ihtiyaçlar. Sorulmayan boş kalır."""
    id: Annotated[str, StringConstraints(pattern=r"^h-[0-9-]{1,38}$")]
    at: Point
    place: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    road: Literal["ok", "bad"] | None = None
    water: Literal["ok", "bad"] | None = None
    power: Literal["ok", "bad"] | None = None
    phone: Literal["ok", "bad"] | None = None
    needs: Annotated[list[Literal["medical", "shelter", "food", "machine", "carry", "animal"]], Field(max_length=6)] = []
    note: Note | None = None
    road_at: Point | None = None                   # yolun kapandığı yer

    @model_validator(mode="after")
    def _road(self) -> Hood:
        if self.road_at and self.road != "bad":
            raise ValueError("only a closed road has a position")
        return self


class Seen(_In):
    """Masa sahadan geleni gördü; isterse kısa yanıt yazar."""
    id: Id
    note: Note | None = None


ONLY = {"wildfire": {"wind", "perimeter"}, "earthquake": {"quake", "shore"}, "flood": set()}   # başka türün kaydı yazılamaz
STEPS = {"asked": 0, "ready": 1, "enroute": 2, "onscene": 3, "done": 4}
REPORTS = {"wildfire": {"fire", "smoke", "trapped", "ok"}, "earthquake": {"collapse", "fire", "trapped", "unreached", "ok"}, "flood": {"flooded", "landslide", "trapped", "unreached", "ok"}}


def _crosses(ring: list[Point]) -> bool:
    """Sınır kendini kesiyor mu? Komşu olmayan kenar çiftleri denenir (en çok 200 köşe)."""
    side = lambda a, b, c: (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    n = len(ring)
    e = [(ring[i], ring[(i + 1) % n]) for i in range(n)]
    return any(side(a, b, c) * side(a, b, d) < 0 and side(c, d, a) * side(c, d, b) < 0
               for i, (a, b) in enumerate(e) for j, (c, d) in enumerate(e) if j > i + 1 and (i, j) != (0, n - 1))


class NewEntry(_In):
    """Günlüğe eklenebilen kayıtlar: rüzgâr, yangın sınırı, yol kapatma/açma, plan onayı, ekip/araç, görev durumu, kapatma."""
    kind: Literal["wind", "perimeter", "road", "plan", "unit", "task", "close", "quake", "report", "shore", "drill", "help", "hood", "seen"]
    role: Role = "Nöbetçi görevli"
    wind: Wind | Literal["forecast"] | None = None
    ring: Annotated[list[Point], Field(min_length=3, max_length=200)] | None = None
    road: Road | None = None
    unit: Unit | None = None
    task: Progress | None = None
    help: Help | None = None
    hood: Hood | None = None
    seen: Seen | None = None
    quake: ManualQuake | ListedQuake | None = None
    report: Report | None = None
    shore: Literal["warning", "none"] | None = None   # AFAD ya da Kandilli'nin tsunami uyarısı; kalkınca "none"
    drill: Literal["pause", "resume"] | None = None   # zamana karşı tatbikatın saati
    items: Annotated[list[PlanItem], Field(max_length=30)] | None = None

    @model_validator(mode="after")
    def _payload(self) -> NewEntry:
        if self.kind == "plan" and not any(i.state == "ok" for i in self.items or []):
            raise ValueError("a plan needs at least one approved task")
        if self.kind in ("road", "unit", "task", "quake", "report", "shore", "drill", "help", "hood", "seen") and getattr(self, self.kind) is None:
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


def _clock() -> datetime:
    return datetime.now(UTC)


def _now() -> str:
    return _clock().isoformat(timespec="seconds")


def _add(con: sqlite3.Connection, iid: int, role: str, kind: str, data: dict, at: str | None = None) -> None:
    con.execute("INSERT INTO log(incident_id, at, role, kind, data) VALUES (?,?,?,?,?)",
                (iid, at or _now(), role, kind, json.dumps(data, ensure_ascii=False)))


def _log(con: sqlite3.Connection, iid: int) -> list[dict]:
    return [{"at": r["at"], "role": r["role"], "identity_verified": bool(r["identity_verified"]), "kind": r["kind"],
             **json.loads(r["data"])} for r in con.execute("SELECT * FROM log WHERE incident_id = ? ORDER BY id", (iid,))]


def _sync(con: sqlite3.Connection, iid: int) -> None:
    """Zamana karşı tatbikatta şimdiye kadar olması gerekenleri günlüğe yazar."""
    first = con.execute("SELECT data FROM log WHERE incident_id = ? ORDER BY id LIMIT 1", (iid,)).fetchone()
    if first is None or "drill" not in json.loads(first["data"]) or con.execute("SELECT 1 FROM log WHERE incident_id = ? AND kind = 'close'", (iid,)).fetchone():
        return
    if not drill.advance(_log(con, iid), _clock()):
        return
    if not con.in_transaction:                     # iki ekran aynı anda sorarsa olay iki kez yazılmasın
        con.execute("BEGIN IMMEDIATE")
    for e in drill.advance(_log(con, iid), _clock()):
        _add(con, iid, e["role"], e["kind"], {k: v for k, v in e.items() if k not in ("at", "role", "kind", "identity_verified")}, e["at"])


def _told(log: list[dict], kind: str) -> list[dict]:
    """Sahadan gelenler: kim, ne zaman yazdı, masa gördü mü, son yanıtı ne. Bildirim değişirse masa yeniden bakar."""
    out: dict[str, dict] = {}
    for e in log:
        if e["kind"] == kind:
            x = e[kind]
            out[x["id"]] = {**x, "told": e["at"], "role": e["role"], "seen": None, "answer": out.get(x["id"], {}).get("answer")}
        elif e["kind"] == "seen" and (x := out.get(e["seen"]["id"])):
            x["seen"] = e["at"]
            if e["seen"]["note"]:
                x["answer"] = {"at": e["at"], "note": e["seen"]["note"]}
    return list(out.values())


def _open_reports(log: list[dict]) -> list[dict]:
    """Kaldırılmamış bildirimler. Muhtar sonradan yazdıysa o yere ulaşılmış demektir: "ulaşılamadı" düşer."""
    heard, asked = {}, {}                          # yer → muhtarın son yazdığı sıra, bildirim → son yazıldığı sıra
    for n, e in enumerate(log):
        if e["kind"] in ("report", "hood"):
            asked[e[e["kind"]]["id"]] = n
            if e["role"] == "Muhtar":
                heard[e[e["kind"]]["place"]] = n
    return [r for r in _told(log, "report") if r["open"] and not (r["kind"] == "unreached" and heard.get(r["place"], -1) > asked[r["id"]])]


def _read(con: sqlite3.Connection, iid: int) -> dict:
    row = con.execute("SELECT * FROM incident WHERE id = ?", (iid,)).fetchone()
    if row is None:
        raise HTTPException(404, "unknown incident")
    log = _log(con, iid)
    last = lambda *kinds: next((e for e in reversed(log) if e["kind"] in kinds), None)
    roads = {e["road"]["id"]: e["road"] for e in log if e["kind"] == "road"}
    newest = lambda kind: {e[kind]["id"]: {"at": e["at"], **e[kind]} for e in log if e["kind"] == kind}
    row, start = dict(row), log[0]
    q = last("quake") or (start if start.get("quake") else None)   # büyüklük bilinmeden açılan depremde boş
    if q:                                          # düzeltilen merkez geçerlidir; ilk değer günlükte kalır
        row |= {"lon": q["quake"]["lon"], "lat": q["quake"]["lat"]}
    return {**row, "wind": last("open", "wind")["wind"], "quake": q and q["quake"], "district": start.get("district"), "parent": start.get("parent"),
            "reports": _open_reports(log), "hoods": _told(log, "hood"), "ring": (last("perimeter") or {}).get("ring"),
            "roads": [r for r in roads.values() if r["closed"]], "plan": last("plan"), "units": list(newest("unit").values()),
            "progress": newest("task"), "help": [h for h in newest("help").values() if h["open"]], "shore": (e := last("shore")) and {"state": e["shore"], "at": e["at"]}, "closed": last("close") is not None, "drill": drill.view(log, _clock()), "log": log}


def _wind_of(w: Wind | str | None, lon: float, lat: float) -> dict | None:
    """Tahmin istendiyse değeri sunucu alır: günlükte "tahmin" yazan değer gerçekten kaynaktan gelmiştir."""
    if w != "forecast":
        return w.model_dump() if w else None
    try:
        f = weather.forecast(lon, lat)
    except weather.WeatherError as e:
        raise HTTPException(503, "weather forecast unavailable") from e
    return {**f["now"], "source": "forecast", "provider": f["provider"]}


def _quake_of(q: ManualQuake | ListedQuake) -> dict:
    """Listeden seçildiyse değerleri sunucu yazar: günlükte "AFAD" yazan deprem gerçekten oradan gelmiştir."""
    if isinstance(q, ManualQuake):
        return {**q.model_dump(), "source": "manual"}
    e = quake.find(q.event)
    if e is None:
        raise HTTPException(503, "earthquake is not in the list any more")
    return {**{k: e[k] for k in ("lon", "lat", "mag", "depth_km", "place", "at")}, "event": e["id"], "source": e["provider"]}


@router.get("")
def list_incidents() -> list[dict]:
    with _db() as con:
        ids = [r["id"] for r in con.execute("SELECT id FROM incident ORDER BY id DESC LIMIT 50").fetchall()]
        for iid in ids:
            _sync(con, iid)
        return [_read(con, iid) for iid in ids]


@router.get("/{iid}")
def get_incident(iid: int) -> dict:
    with _db() as con:
        _sync(con, iid)
        return _read(con, iid)


@router.post("", status_code=201)
def open_incident(body: NewIncident) -> dict:
    data = {"wind": _wind_of(body.wind, body.lon, body.lat)}
    if body.quake:
        data["quake"] = _quake_of(body.quake)
    if body.district:
        data["district"] = body.district
    lon, lat = (data["quake"]["lon"], data["quake"]["lat"]) if body.quake else (body.lon, body.lat)
    with _db() as con:
        if body.parent is not None:
            _read(con, body.parent)                # yoksa 404
            data["parent"] = body.parent
        iid = con.execute("INSERT INTO incident(hazard, mode, lon, lat, started_at, created_at) VALUES (?,?,?,?,?,?)",
                          (body.hazard, body.mode, lon, lat, body.started_at.astimezone(UTC).isoformat(timespec="seconds"),
                           _now())).lastrowid
        _add(con, iid, body.role, "open", data)
        return _read(con, iid)


class NewDrill(_In):
    scenario: Literal["deprem", "sel"]


@router.post("/drill", status_code=201)
def open_drill(body: NewDrill) -> dict:
    """Zamana karşı tatbikatı başlatır: olaylar kayıt okundukça sırayla gelir (drill.py)."""
    s = drill.SCENARIOS[body.scenario]
    data = {"wind": None, "district": s.district, "drill": body.scenario}
    if s.quake:
        data["quake"] = _quake_of(ListedQuake(event=s.quake))
    lon, lat = (data["quake"]["lon"], data["quake"]["lat"]) if s.quake else s.at
    with _db() as con:
        iid = con.execute("INSERT INTO incident(hazard, mode, lon, lat, started_at, created_at) VALUES (?,'drill',?,?,?,?)",
                          (s.hazard, lon, lat, _now(), _now())).lastrowid
        _add(con, iid, "Nöbetçi görevli", "open", data)
        return _read(con, iid)


@router.post("/{iid}/log", status_code=201)
def add_entry(iid: int, body: NewEntry) -> dict:
    wind = shock = None
    if body.kind == "quake":
        shock = _quake_of(body.quake)
    if body.kind == "wind":                        # ağ isteği veritabanı kilidi alınmadan yapılır
        i = get_incident(iid)
        wind = _wind_of(body.wind, i["lon"], i["lat"])
    with _db() as con:
        con.execute("BEGIN IMMEDIATE")             # aynı anda iki masadan yazılırsa kapanmış olaya kayıt düşmesin
        _sync(con, iid)
        now = _read(con, iid)
        if now["closed"]:
            raise HTTPException(409, "incident is closed")
        game = now["drill"]
        if (body.kind == "drill" and (game is None or game["paused"] == (body.drill == "pause"))) or (game and game["paused"] and body.kind not in ("drill", "close")):
            raise HTTPException(409, "drill clock does not allow this entry")
        special = set().union(*ONLY.values())
        if (body.kind in special - ONLY[now["hazard"]]) or (body.kind == "report" and body.report.kind not in REPORTS[now["hazard"]]):
            raise HTTPException(409, "entry does not fit this kind of incident")
        if body.task and body.task.id not in {i["id"] for i in (now["plan"] or {}).get("items", []) if i["state"] == "ok"}:
            raise HTTPException(409, "task is not in the approved plan")
        had = lambda uid: next((u for u in now["units"] if u["id"] == uid), None)
        # masa ile birim aynı anda yazabilir: biten iş yeniden açılmaz, geriye gitmez
        if body.unit and (was := had(body.unit.id)) and (was["state"] in ("done", "cancelled") or STEPS.get(body.unit.state, 9) < STEPS.get(was["state"], 0)):
            raise HTTPException(409, "unit is already further")
        if body.help and body.help.open and ((was := had(body.help.id)) is None or was["state"] in ("done", "cancelled")):
            raise HTTPException(409, "unit is not on duty")
        if body.seen and not any(x["id"] == body.seen.id for x in (*now["reports"], *now["hoods"])):
            raise HTTPException(409, "nothing to answer")
        old = (body.unit and had(body.unit.id)) or {}
        unit = body.unit and {**body.unit.model_dump(), "team": old.get("team"), "name": old.get("name")}
        data = {"wind": {"wind": wind}, "quake": {"quake": shock}, "report": {"report": body.report.model_dump() if body.report else None}, "shore": {"shore": body.shore}, "drill": {"drill": body.drill}, "help": {"help": body.help.model_dump() if body.help else None},
                "hood": {"hood": body.hood.model_dump() if body.hood else None}, "seen": {"seen": body.seen.model_dump() if body.seen else None}, "close": {}, "perimeter": {"ring": body.ring},
                "road": {"road": body.road.model_dump() if body.road else None},
                "plan": {"items": [i.model_dump() for i in body.items or []]},
                "unit": {"unit": unit}, "task": {"task": body.task.model_dump() if body.task else None}}[body.kind]
        _add(con, iid, body.role, body.kind, data)
        return _read(con, iid)
