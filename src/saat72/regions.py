"""Çalışma bölgeleri ve olaylar (configs/regions.toml). Bölgeye özgü her bilgi buradan okunur."""

from __future__ import annotations

import math
import tomllib
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path

import geopandas as gpd
from shapely.geometry import box

ROOT = Path(__file__).resolve().parents[2]
CONFIG = ROOT / "configs/regions.toml"


@dataclass(frozen=True)
class Event:
    key: str
    hazard: str
    name: str
    origin_utc: str
    shaking: tuple[dict, ...] = ()


@dataclass(frozen=True)
class Area:
    name: str
    event: Event
    role: str
    boundary: dict = field(hash=False)
    crs_setting: str = "auto"
    ems_aoi: str | None = None
    imagery: str | None = None
    population_url: str = ""

    @property
    def headline(self) -> bool:
        return self.role == "headline"

    def polygon(self, crs: str | int = 4326):
        """Bölge sınırı (tek poligon) istenen koordinat sisteminde."""
        return _boundary_4326(self.name, str(CONFIG), CONFIG.stat().st_mtime).to_crs(crs).iloc[0]

    @property
    def crs(self) -> str:
        if self.crs_setting != "auto":
            return self.crs_setting
        c = self.polygon(4326).centroid
        return utm_crs(c.x, c.y)

    def population_source(self) -> str:
        """Bölge merkezinin düştüğü 30°'lik nüfus karosu (GDAL uzaktan okuma yolu)."""
        c = self.polygon(4326).centroid
        lat, lon = 30 * math.floor(c.y / 30), 30 * math.floor(c.x / 30)
        return "/vsicurl/" + self.population_url.format(lat=lat, lon=lon)


def utm_crs(lon: float, lat: float) -> str:
    zone = int((lon + 180) // 6) + 1
    return f"EPSG:{32600 + zone if lat >= 0 else 32700 + zone}"


@cache
def _load(path: str, mtime: float) -> tuple[dict, dict[str, Area]]:
    cfg = tomllib.loads(Path(path).read_text(encoding="utf-8"))
    d = cfg.get("defaults", {})
    events = {k: Event(key=k, hazard=v["hazard"], name=v.get("name", k), origin_utc=v["origin_utc"],
                       shaking=tuple(v.get("shaking", ()))) for k, v in cfg["events"].items()}
    areas = {}
    for name, v in cfg["areas"].items():
        areas[name] = Area(name=name, event=events[v["event"]], role=v.get("role", "headline"),
                           boundary=v["boundary"], crs_setting=v.get("crs", d.get("crs", "auto")),
                           ems_aoi=v.get("ems_aoi"), imagery=v.get("imagery"),
                           population_url=v.get("population_url", d.get("population_url", "")))
    return events, areas


def areas() -> dict[str, Area]:
    """Tüm bölgeler (config sırasıyla)."""
    return _load(str(CONFIG), CONFIG.stat().st_mtime)[1]


def area(name: str) -> Area:
    return areas()[name]


@cache
def _boundary_4326(name: str, path: str, mtime: float) -> gpd.GeoSeries:  # path/mtime: önbellek anahtarı
    b = areas()[name].boundary
    if b["source"] == "ems":
        inv = gpd.read_file(ROOT / "data/raw/ems/aoi_inventory.geojson").dissolve("aoi").reset_index()
        g = inv.loc[inv.aoi == b["aoi"]].to_crs(4326).geometry
    elif b["source"] == "file":
        g = gpd.GeoSeries([gpd.read_file(ROOT / b["path"]).to_crs(4326).union_all()], crs=4326)
    elif b["source"] == "bbox":
        g = gpd.GeoSeries([box(*b["bbox"])], crs=4326)
    else:
        raise ValueError(f"unknown boundary source: {b['source']}")
    if g.empty:
        raise ValueError(f"empty boundary for area {name}")
    return g.reset_index(drop=True)
