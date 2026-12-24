"""İnternetsiz yer arama: mahalle, sokak, kapı no, işletme ve kurum (altlik.db içindeki dizin, scripts/build_basemap.py).

Sorgu dışarı gönderilmez. Harf işaretleri ve kısaltmalar önemsizdir ("tasyaka 625 sk" = "Taşyaka 625. Sokak").
Bulunamazsa önce kapı numarası atılır, sonra benzer yazılışa bakılır; ikisi de yanıtta belirtilir.
"""

from __future__ import annotations

import math
import re
import sqlite3
from contextlib import closing
from difflib import get_close_matches
from functools import lru_cache
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from saat72.api import basemap

router = APIRouter(prefix="/api/search", tags=["search"])
ASCII = str.maketrans("ıçğöşüâîû", "icgosuaiu", "\u0307")   # u0307: "İ" küçülünce kalan nokta
SHORT = {**dict.fromkeys(["sk", "sok", "sokagi", "sokag"], "sokak"), **dict.fromkeys(["cd", "cad", "caddesi"], "cadde"),
         **dict.fromkeys(["mh", "mah", "mahallesi"], "mahalle"), **dict.fromkeys(["blv", "bulv", "bulvari"], "bulvar")}
SCHEMA = """
CREATE TABLE place (id INTEGER PRIMARY KEY, name TEXT, norm TEXT, kind TEXT, area TEXT, lon REAL, lat REAL, rank INT);
CREATE VIRTUAL TABLE place_fts USING fts5(text, content='', tokenize='unicode61');
"""
BOX = (27.0, 36.2, 30.0, 37.7)


CONTACT = re.compile(r"\S*@\S+\.\w+|https?:\S+|www\.\S+|(?<!\d)(?:\+?9?0[\s\-.(]*)?[2-5]\d{2}[\s\-.)]*\d{3}[\s\-.]*\d{2}[\s\-.]*\d{2}(?!\d)|\be-?mail:?|\btel(?:efon)?:", re.IGNORECASE)


def without_contact(text: str) -> str:
    """Ad ya da adresin içine yazılmış telefon, e-posta ve internet adresini atar."""
    return re.sub(r"\s{2,}", " ", CONTACT.sub(" ", text.replace("\n", " ").replace("\\n", " "))).strip(" ,;:/&.|-")


def tokens(text: str) -> list[str]:
    words = re.findall(r"[a-z0-9]+", text.lower().translate(ASCII))
    return [SHORT.get(w, w) for w in words if w != "no"]


@lru_cache(2)
def _vocab(path: str, mtime: float) -> dict[str, list[str]]:
    """Dizindeki kelimeler, ilk harfe göre: yazım hatasında en yakını aranır."""
    out: dict[str, list[str]] = {}
    with closing(_open(Path(path))) as db:
        db.execute("CREATE VIRTUAL TABLE temp.v USING fts5vocab('main', 'place_fts', 'row')")
        for (w,) in db.execute("SELECT term FROM temp.v WHERE length(term) > 2"):
            out.setdefault(w[0], []).append(w)
    return out


def _open(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro&immutable=1", uri=True)


def _find(db: sqlite3.Connection, words: list[str], at: tuple[float, float] | None, limit: int) -> list[dict]:
    match = " ".join(f'"{w}"*' for w in words)
    rows = db.execute("SELECT p.name, p.norm, p.kind, p.area, p.lon, p.lat, p.rank FROM place_fts f JOIN place p ON p.id = f.rowid "
                      "WHERE place_fts MATCH ? LIMIT 8000", (match,)).fetchall()
    q, nums = " ".join(words), {w for w in words if w[0].isdigit()}

    def score(r: tuple) -> float:
        name = r[1].split()
        km = math.hypot((r[4] - at[0]) * 89, (r[5] - at[1]) * 111) if at else 0
        hit = -32 if r[1] == q else -20 if r[1].startswith(q) else 0
        if nums:                                               # "12" yazıldıysa 12 numara, 128'den önce gelir
            hit -= 20 * len(nums.intersection(name + tokens(r[3] or "")))
        return hit + 10 * r[6] - 8 * sum(w in name for w in words) + 8 * math.log1p(km)   # yakın ve önemli olan öne geçer
    out: list[dict] = []
    for n, _, k, a, x, y, _ in sorted(rows, key=score):
        if len(out) == limit:
            break
        if not any(h["name"] == n and h["kind"] == k and abs(h["lon"] - x) + abs(h["lat"] - y) < 0.003 for h in out):   # aynı yerin ikinci kaydı
            out.append({"name": n, "kind": k, "area": a, "lon": x, "lat": y})
    return out


@router.get("")
def search(q: Annotated[str, Query(min_length=2, max_length=120)], lon: float | None = None, lat: float | None = None,
           limit: Annotated[int, Query(ge=1, le=20)] = 8) -> dict:
    c = re.fullmatch(r"\s*(\d{2}[.,]\d+)\s*[,;\s]\s*(\d{2}[.,]\d+)\s*", q)
    if c:                                                      # koordinat: "36.5735, 29.0765" (sıra fark etmez)
        a, b = (float(v.replace(",", ".")) for v in c.groups())
        for x, y in ((b, a), (a, b)):
            if BOX[0] <= x <= BOX[2] and BOX[1] <= y <= BOX[3]:
                return {"note": None, "results": [{"name": f"{y:.5f}, {x:.5f}", "kind": "Koordinat", "area": None, "lon": x, "lat": y}]}
    if not basemap.FILE.exists():
        raise HTTPException(503, "offline map missing: run scripts/demo_data.py get")
    words, at = tokens(q), (lon, lat) if lon is not None and lat is not None else None
    if not words:
        return {"note": None, "results": []}
    with closing(_open(basemap.FILE)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name = 'place'").fetchone():
            raise HTTPException(503, "place index missing")
        if hits := _find(db, words, at, limit):
            return {"note": None, "results": hits}
        if len(words) > 1 and words[-1][0].isdigit():          # "taşyaka 625": o numaralı sokaklar, sonra numarasız sonuçlar
            streets = [h for h in _find(db, [words[-1], "sokak"], at, 3) if h["kind"] == "Sokak"]
            if hits := (streets + _find(db, words[:-1], at, limit))[:limit]:
                return {"note": "number", "results": hits}
        vocab, fixed = _vocab(str(basemap.FILE), basemap.FILE.stat().st_mtime), []
        for w in words:
            near = vocab.get(w[0], [])
            ok = w.isdigit() or any(v.startswith(w) for v in near)
            fixed.append(w if ok else next(iter(get_close_matches(w, near, 1, 0.72)), w))
        hits = _find(db, fixed, at, limit) if fixed != words else []
        return {"note": "similar" if hits else None, "results": hits}
