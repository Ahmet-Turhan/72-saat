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
    end_utc: str | None = None
    name_tr: str | None = None  # panelde Türkçe ad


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
    reference: dict | None = field(default=None, hash=False)
    scenario: dict | None = field(default=None, hash=False)  # senaryo parametreleri (ör. tutuşma noktası, rüzgâr)
    label: str = ""  # panelde ve raporda görünen ad
    label_tr: str = ""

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
        """Bölge merkezinin düştüğü 10°'lik nüfus karosu (GDAL uzaktan okuma yolu)."""
        c = self.polygon(4326).centroid
        lat, lon = 10 * math.floor(c.y / 10), 10 * math.floor(c.x / 10)
        return "/vsicurl/" + self.population_url.format(lat=lat, lon=lon)


def utm_crs(lon: float, lat: float) -> str:
    zone = int((lon + 180) // 6) + 1
    return f"EPSG:{32600 + zone if lat >= 0 else 32700 + zone}"


@cache
def _load(path: str, mtime: float) -> tuple[dict, dict[str, Area]]:
    cfg = tomllib.loads(Path(path).read_text(encoding="utf-8"))
    d = cfg.get("defaults", {})
    events = {k: Event(key=k, hazard=v["hazard"], name=v.get("name", k), origin_utc=v["origin_utc"],
                       shaking=tuple(v.get("shaking", ())), end_utc=v.get("end_utc"),
                       name_tr=v.get("name_tr"))
              for k, v in cfg["events"].items()}
    areas = {}
    for name, v in cfg["areas"].items():
        areas[name] = Area(name=name, event=events[v["event"]], role=v.get("role", "headline"),
                           boundary=v["boundary"], crs_setting=v.get("crs", d.get("crs", "auto")),
                           ems_aoi=v.get("ems_aoi"), imagery=v.get("imagery"),
                           population_url=v.get("population_url", d.get("population_url", "")),
                           reference=v.get("reference"), scenario=v.get("scenario"),
                           label=v.get("label", name), label_tr=v.get("label_tr", v.get("label", name)))
    return events, areas


def areas(hazard: str | None = None) -> dict[str, Area]:
    """Bölgeler (config sırasıyla); hazard verilirse yalnız o afet türü."""
    a = _load(str(CONFIG), CONFIG.stat().st_mtime)[1]
    return {k: v for k, v in a.items() if hazard is None or v.event.hazard == hazard}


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
    elif b["source"] == "effis":
        # yanık alan sınırının dış kutusu + pay (metrik koordinatta)
        per = effis_perimeter(b["year"], b["id"])
        c = per.iloc[0].representative_point()  # UTM dilimi seçimi için yaklaşık konum yeterli
        crs = utm_crs(c.x, c.y)
        g = gpd.GeoSeries([box(*per.to_crs(crs).buffer(b.get("buffer_m", 0)).total_bounds)], crs=crs).to_crs(4326)
    elif b["source"] == "bbox":
        g = gpd.GeoSeries([box(*b["bbox"])], crs=4326)
    else:
        raise ValueError(f"unknown boundary source: {b['source']}")
    if g.empty:
        raise ValueError(f"empty boundary for area {name}")
    return g.reset_index(drop=True)


def effis_perimeter(year: int, fire_id: int) -> gpd.GeoSeries:
    """EFFIS yanık alan sınırı (EPSG:4326); dosya scripts/fire_reference.py ile indirilir."""
    f = ROOT / f"data/raw/effis/effis_ba_{year}.geojson"
    g = gpd.read_file(f)
    g = g.loc[g["id"].astype(int) == int(fire_id)]
    if g.empty:
        raise ValueError(f"EFFIS fire {fire_id} not found in {f.name}")
    return g.to_crs(4326).geometry.reset_index(drop=True)

