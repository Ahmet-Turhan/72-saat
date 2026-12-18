"""Maxar Open Data STAC kataloğundan Kahramanmaraş koleksiyonunun envanterini çıkarır.

Her görüntü karesi (item) için: çekim zamanı, ayak izi, bulut oranı, bakış açısı, GSD, görüntü URL'si.
Çıktı: data/raw/maxar/inventory.geojson
"""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urljoin

import geopandas as gpd
import requests
from shapely.geometry import shape

ROOT = "https://maxar-opendata.s3.amazonaws.com/events/Kahramanmaras-turkey-earthquake-23/collection.json"
OUT = Path("data/raw/maxar/inventory.geojson")
session = requests.Session()


def get_json(url: str) -> dict:
    r = session.get(url, timeout=60)
    r.raise_for_status()
    return r.json()


def links(doc: dict, base: str, rel: str) -> list[str]:
    return [urljoin(base, link["href"]) for link in doc.get("links", []) if link["rel"] == rel]


def parse_item(url: str) -> dict:
    it = get_json(url)
    p = it["properties"]
    visual = it.get("assets", {}).get("visual", {}).get("href")
    return {
        "item_id": it["id"],
        "catalog_id": p.get("catalog_id"),
        "datetime": p.get("datetime"),
        "platform": p.get("platform"),
        "gsd": p.get("gsd"),
        "off_nadir": p.get("view:off_nadir"),
        "sun_elev": p.get("view:sun_elevation"),
        "cloud": p.get("tile:clouds_percent"),
        "quadkey": p.get("quadkey"),
        "epsg": p.get("proj:epsg"),
        "visual_href": urljoin(url, visual) if visual else None,
        "geometry": shape(it["geometry"]),
    }


def main() -> None:
    root = get_json(ROOT)
    acq_urls = links(root, ROOT, "child")
    print(f"acquisition collections: {len(acq_urls)}")

    with ThreadPoolExecutor(16) as ex:
        acq_docs = list(ex.map(get_json, acq_urls))
    item_urls = [u for d, base in zip(acq_docs, acq_urls) for u in links(d, base, "item")]
    print(f"items: {len(item_urls)}")

    with ThreadPoolExecutor(32) as ex:
        rows = list(ex.map(parse_item, item_urls))

    gdf = gpd.GeoDataFrame(rows, crs="EPSG:4326")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    gdf.to_file(OUT, driver="GeoJSON")
    # ilk item'ın ham hali, alan adlarını görmek için
    (OUT.parent / "sample_item.json").write_text(json.dumps(get_json(item_urls[0]), indent=1))
    print(gdf.drop(columns="geometry").describe(include="all").T[["count", "unique", "top"]])
    print(gdf["datetime"].str[:10].value_counts().sort_index())


if __name__ == "__main__":
    main()
