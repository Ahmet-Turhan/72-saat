"""Hava tahmini: değiştirilebilir kaynak. İlk kaynak Open-Meteo (anahtarsız; ücretsiz kullanım ticari olmayan amaçla).

Başka kaynağa geçmek için `fetch(lon, lat) -> dict` imzasında bir işlev yazıp SOURCES'a eklemek ve SAAT72_WEATHER ile
seçmek yeter. Değerler ölçüm değil model tahminidir; vadide ve kıyıda yerel rüzgâr farklı olabilir.
Dışarıya yalnız yaklaşık konum gider (0,01°, ~1 km).
"""

from __future__ import annotations

import json
import os
import time
import urllib.parse
import urllib.request
from collections.abc import Callable
from datetime import UTC, datetime
from threading import Lock
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

TTL_S, TIMEOUT_S, HOURS = 600, 8, 12
VARS = "wind_speed_10m,wind_direction_10m,wind_gusts_10m"
EXTRA = "temperature_2m,relative_humidity_2m"        # bilgi amaçlı: gelmezse rüzgâr yine gösterilir
router = APIRouter(prefix="/api/weather", tags=["weather"])
_cache: dict[tuple, tuple[float, dict]] = {}
_lock = Lock()


class WeatherError(Exception):
    """Tahmin alınamadı: ekranda elle giriş önerilir."""


def _utc(t: str) -> str:
    return datetime.fromisoformat(t).replace(tzinfo=UTC).isoformat()


def _wind(speed: float, deg: float, gust: float | None, temp: float | None, humidity: float | None, at: str) -> dict:
    return {"from_deg": round(float(deg)) % 360, "kmh": round(float(speed), 1),
            "gust_kmh": None if gust is None else round(float(gust), 1),
            "temp_c": temp, "humidity": humidity, "valid_at": _utc(at)}


def open_meteo(lon: float, lat: float) -> dict:
    q = urllib.parse.urlencode({"latitude": lat, "longitude": lon, "current": f"{VARS},{EXTRA}", "hourly": f"{VARS},{EXTRA}", "forecast_hours": HOURS + 1,
                                "timezone": "UTC", "wind_speed_unit": "kmh"})
    with urllib.request.urlopen(f"https://api.open-meteo.com/v1/forecast?{q}", timeout=TIMEOUT_S) as r:
        d = json.load(r)
    c, h, keys, extra = d["current"], d["hourly"], VARS.split(","), EXTRA.split(",")
    now = _wind(*(c[k] for k in keys), *(c.get(k) for k in extra), c["time"])
    # saatlik dizide eksik değer olabilir: o saat atlanır, doldurulmaz
    rows = [_wind(*v) for v in zip(*(h[k] for k in keys), *(h.get(k) or [None] * len(h["time"]) for k in extra), h["time"], strict=True) if None not in v[:2]]
    return {"provider": "Open-Meteo", "now": now, "hours": [x for x in rows if x["valid_at"] > now["valid_at"]][:HOURS]}


def open_meteo_rain(lon: float, lat: float) -> dict:
    """Son 24 saatin ve gelecek 24 saatin saatlik yağışı (mm). İkisi de model tahminidir, ölçüm değildir."""
    q = urllib.parse.urlencode({"latitude": lat, "longitude": lon, "hourly": "precipitation", "past_hours": 24, "forecast_hours": 24, "timezone": "UTC"})
    with urllib.request.urlopen(f"https://api.open-meteo.com/v1/forecast?{q}", timeout=TIMEOUT_S) as r:
        h = json.load(r)["hourly"]
    # eksik saat sıfır sayılmaz: dizinin tamamı yoksa tahmin yok sayılır
    if len(h["time"]) < 48 or None in h["precipitation"][:48]:
        raise ValueError("rainfall series is incomplete")
    return {"provider": "Open-Meteo", "hours": [{"valid_at": _utc(t), "mm": round(float(v), 1)} for t, v in zip(h["time"][:48], h["precipitation"][:48], strict=True)]}


SOURCES: dict[str, Callable[[float, float], dict]] = {"open-meteo": open_meteo}
RAIN: dict[str, Callable[[float, float], dict]] = {"open-meteo": open_meteo_rain}


def forecast(lon: float, lat: float, sources: dict[str, Callable[[float, float], dict]] | None = None) -> dict:
    """10 dakika önbellekli tahmin; alınamazsa WeatherError. Bayat değer sessizce yeniymiş gibi verilmez."""
    name = os.environ.get("SAAT72_WEATHER", "open-meteo")
    sources = SOURCES if sources is None else sources
    key = (name, sources is RAIN, round(lon, 2), round(lat, 2))
    with _lock:
        hit = _cache.get(key)
    if hit and time.monotonic() - hit[0] < TTL_S:
        return hit[1]
    try:
        data = {**sources[name](key[2], key[3]), "fetched_at": datetime.now(UTC).isoformat(timespec="seconds")}
    except (OSError, ValueError, KeyError, TypeError) as e:
        raise WeatherError(str(e)) from e
    with _lock:
        if len(_cache) > 500:
            _cache.clear()
        _cache[key] = (time.monotonic(), data)
    return data


@router.get("")
def get_weather(lon: Annotated[float, Query(ge=27.0, le=30.0)], lat: Annotated[float, Query(ge=36.2, le=37.7)]) -> dict:
    try:
        return forecast(lon, lat)
    except WeatherError as e:
        raise HTTPException(503, "weather forecast unavailable") from e


@router.get("/rain")
def get_rain(lon: Annotated[float, Query(ge=27.0, le=30.0)], lat: Annotated[float, Query(ge=36.2, le=37.7)]) -> dict:
    try:
        return forecast(lon, lat, RAIN)
    except WeatherError as e:
        raise HTTPException(503, "rainfall forecast unavailable") from e
