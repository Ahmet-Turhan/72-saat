"""Deprem: son depremlerin listesi (AFAD ve USGS) ve hazır tatbikat senaryosu.

Sarsıntı şiddeti verilmez: denenen formül, bölgede hissedilmiş depremlerde sınavı geçemedi (scripts/check_shaking.py).
Kaynağa yalnız bölge ve tarih aralığı gider. AFAD hizmeti son birkaç haftayı verir ve bölgedeki bazı depremleri içermez;
bu yüzden USGS listesi eklenir, aynı deprem iki kaynakta varsa AFAD'ınki kalır. İki kaynağın saati de UTC'dir.
"""

from __future__ import annotations

import json
import math
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Lock

from fastapi import APIRouter, HTTPException

BBOX = (25.0, 34.5, 32.0, 39.3)                     # merkez üssü Muğla dışında, denizde ya da komşu ilde olabilir
DAYS, MIN_MAG, TTL_S, TIMEOUT_S, LIMIT = 30, 3.0, 120, 10, 25
# 25 Nisan 1957 Fethiye depremi: ISC-GEM kataloğundaki yer, derinlik ve büyüklük (USGS iscgem886448)
SCENARIO = {"id": "senaryo-1957", "provider": "ISC-GEM", "at": None, "mag": 7.3, "depth_km": 35.0, "lon": 28.699, "lat": 36.405,
            "place": "25 Nisan 1957 Fethiye depremi"}
router = APIRouter(prefix="/api/quakes", tags=["quakes"])
_cache: tuple[float, dict] | None = None
_lock = Lock()


def _get(url: str) -> object:
    with urllib.request.urlopen(url, timeout=TIMEOUT_S) as r:
        return json.load(r)


def _afad(start: datetime, end: datetime) -> list[dict]:
    q = urllib.parse.urlencode({"start": f"{start:%Y-%m-%dT%H:%M:%S}", "end": f"{end:%Y-%m-%dT%H:%M:%S}", "minlon": BBOX[0], "minlat": BBOX[1],
                                "maxlon": BBOX[2], "maxlat": BBOX[3], "minmag": MIN_MAG})
    return [{"id": f"afad-{e['eventID']}", "provider": "AFAD", "at": datetime.fromisoformat(e["date"]).replace(tzinfo=UTC).isoformat(timespec="seconds"),
             "mag": float(e["magnitude"]), "depth_km": float(e["depth"]), "lon": float(e["longitude"]), "lat": float(e["latitude"]), "place": e["location"]}
            for e in _get(f"https://deprem.afad.gov.tr/apiv2/event/filter?{q}")]


def _usgs(start: datetime, end: datetime) -> list[dict]:
    q = urllib.parse.urlencode({"format": "geojson", "starttime": f"{start:%Y-%m-%dT%H:%M:%S}", "endtime": f"{end:%Y-%m-%dT%H:%M:%S}", "minlongitude": BBOX[0],
                                "minlatitude": BBOX[1], "maxlongitude": BBOX[2], "maxlatitude": BBOX[3], "minmagnitude": MIN_MAG})
    out = []
    for f in _get(f"https://earthquake.usgs.gov/fdsnws/event/1/query?{q}")["features"]:
        p, (lon, lat, depth) = f["properties"], f["geometry"]["coordinates"]
        out.append({"id": f"usgs-{f['id']}", "provider": "USGS", "at": datetime.fromtimestamp(p["time"] / 1000, UTC).isoformat(timespec="seconds"),
                    "mag": round(float(p["mag"]), 1), "depth_km": None if depth is None else round(float(depth), 1), "lon": lon, "lat": lat, "place": p["place"]})
    return out


def _same(a: dict, b: dict) -> bool:
    """Aynı deprem iki kaynakta birkaç saniye ve birkaç on km farkla yazılır."""
    dt = abs((datetime.fromisoformat(a["at"]) - datetime.fromisoformat(b["at"])).total_seconds())
    return dt <= 60 and math.hypot(a["lon"] - b["lon"], a["lat"] - b["lat"]) <= 1


def recent() -> dict:
    """Son 30 günün depremleri, yeniden eskiye. Bir kaynak yanıt vermezse adı `failed` içinde döner; boş liste "deprem yok" sanılmasın."""
    global _cache
    with _lock:
        if _cache and time.monotonic() - _cache[0] < TTL_S:
            return _cache[1]
    end = datetime.now(UTC)
    start, got, failed = end - timedelta(days=DAYS), {}, []

    def ask(source: tuple) -> None:
        try:
            got[source[0]] = source[1](start, end)
        except (OSError, ValueError, KeyError, TypeError):
            failed.append(source[0])

    with ThreadPoolExecutor(2) as ex:
        list(ex.map(ask, (("AFAD", _afad), ("USGS", _usgs))))
    first = got.get("AFAD", [])
    rows = first + [u for u in got.get("USGS", []) if not any(_same(u, a) for a in first)]
    out = {"events": sorted(rows, key=lambda e: e["at"], reverse=True)[:LIMIT], "failed": sorted(failed), "days": DAYS, "min_mag": MIN_MAG,
           "fetched_at": end.isoformat(timespec="seconds")}
    if not failed:                                  # eksik yanıt saklanmaz: sonraki istek yeniden dener
        with _lock:
            _cache = (time.monotonic(), out)
    return out


def find(event_id: str) -> dict | None:
    """Kayda geçecek değer istemciden değil buradan okunur."""
    return SCENARIO if event_id == SCENARIO["id"] else next((e for e in recent()["events"] if e["id"] == event_id), None)


@router.get("")
def list_quakes() -> dict:
    out = recent()
    if len(out["failed"]) == 2:
        raise HTTPException(503, "earthquake lists unavailable")
    return out
