"""Pilot ekranın internetsiz altlık haritası: data/panel/altlik.db (SQLite) ve web/public/pilot/yazi (yazı tipi).

- vector: yol, akarsu, su, koy adı karoları (Mapbox Vector Tile, z6-13), yereldeki OSM ülke dosyasından
- detail: Fethiye ve çevresinde binalar ve arazi kullanımı (z14), il genelinde işletme ve kurum adları (z13-14)
- land: Fethiye ve çevresinde 10 m arazi örtüsü, kenarları yumuşatılmış (z13-14)
- yer: arama dizini (mahalle, sokak, kapı no, işletme, kurum)
- dem: yükseklik karoları (Terrarium kodlu WebP, 0,5 m adım, z6-12), arazi gölgesi için
Kullanım: python -I scripts/build_basemap.py [--only vector|detail|land|yer|dem|yazi]
"""

from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import sqlite3
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import rasterio
from affine import Affine
from PIL import Image
from rasterio.features import shapes, sieve
from rasterio.warp import Resampling, reproject
from rasterio.windows import from_bounds as window_from_bounds
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree
from shapely import (
    STRtree,
    box,
    get_coordinates,
    line_merge,
    points,
    polygonize,
    unary_union,
)
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).parent))
sys.path.insert(0, str(ROOT / "src"))
from build_pilot_map import (
    BBOX,
    CACHE,
    CLASSES,
    CRS,
    OSM_DATE,
    PBF,
    STATIONS,
    WC,
    _layer,
    _tile_xy,
)

from saat72.api import search

OUT = ROOT / "data/panel/altlik.db"
FONTS = ROOT / "web/public/pilot/yazi"
DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{}/{}/{}.png"
GLYPHS = "https://tiles.openfreemap.org/fonts/{}/{}.pbf"      # Noto Sans (SIL OFL 1.1)
FETHIYE = (28.85, 36.45, 29.45, 36.85)                         # Göcek - Seydikemer: ayrıntılı bölge
MSB = ROOT / "data/raw/msbuildings"                            # Microsoft GlobalMLBuildingFootprints (ODbL), indirme: scripts/infer_turkey.py
MS_PARTS = ("part-00191-", "part-00140-")                      # Fethiye'yi örten iki dosya (quadkey 122101223, 122103001)
OVERTURE = ROOT / "data/raw/overture/mugla_places.parquet"     # scripts/fetch_overture.py
MAX_Z = 13                                                     # yakında büyütülür; 4096'lık karoda ~1 m ayrıntı
CLASS = {**dict.fromkeys(["motorway", "trunk", "primary", "secondary"], "main"), **dict.fromkeys(["tertiary", "unclassified"], "minor"),
         **dict.fromkeys(["residential", "living_street", "service", "road", "pedestrian"], "street"), "track": "track"}
LINES = "highway IS NOT NULL OR waterway IS NOT NULL OR other_tags LIKE '%coastline%' OR other_tags LIKE '%\"natural\"%'"


def tag(s: pd.Series, key: str) -> pd.Series:
    return s.str.extract(rf'"{key}"=>"([^"]*)"')[0]


def cut(name: str, layer: str, where: str, bbox: tuple = BBOX) -> gpd.GeoDataFrame:
    f = CACHE / f"mugla_{name}.gpkg"                           # ülke dosyasını taramak ~2 dk: parça bir kez kesilir
    if not f.exists():
        pyogrio.read_dataframe(PBF, layer=layer, bbox=bbox, where=where).to_file(f)
    return pyogrio.read_dataframe(f)


def sea(coast: gpd.GeoSeries, islands: gpd.GeoSeries):
    """Kıyı çizgisinden deniz alanı: OSM'de kıyının solu kara, sağı denizdir. Kapalı çizgiler adadır, düşülür."""
    frame = box(*BBOX)
    parts = polygonize([unary_union([*coast.intersection(frame), frame.exterior])]).geoms
    votes = np.zeros((len(parts), 2))
    c, line = get_coordinates(coast.to_numpy(), return_index=True)
    a, b = (k[line[:-1] == line[1:]] for k in (c[:-1], c[1:]))
    d = np.hypot(*(b - a).T)
    a, b, d = a[d > 0], b[d > 0], d[d > 0]
    n = np.c_[b[:, 1] - a[:, 1], a[:, 0] - b[:, 0]] / d[:, None] * 1e-6
    for side, sign in ((0, 1), (1, -1)):                       # 0: sağ (deniz), 1: sol (kara)
        part, seg = STRtree(points((a + b) / 2 + sign * n)).query(parts, predicate="contains")
        np.add.at(votes[:, side], part, d[seg])
    mixed = (np.minimum(*votes.T) > 0.05 * votes.sum(1)) & (votes.sum(1) > 0)
    print("deniz parçası", int((votes[:, 0] > votes[:, 1]).sum()), "| kara", int((votes[:, 1] > votes[:, 0]).sum()),
          "| kararsız", int(mixed.sum()), "| kıyısız", int((votes.sum(1) == 0).sum()))
    return unary_union([p for p, v in zip(parts, votes, strict=True) if v[0] > v[1]]).difference(unary_union(islands.to_numpy()))


def foreign_islands(water) -> list:
    """Türkiye dosyasında olmayan adalar (Kos, Sömbeki, Rodos): denizin tamamen içinde kalan WorldCover kara parçaları."""
    with rasterio.open(WC, OVERVIEW_LEVEL=0) as src:           # yalnız başlık okunur; pikseller build_pilot_map çıktısından
        win = window_from_bounds(*BBOX, src.transform).round_offsets().round_lengths()
        tr = src.window_transform(win) * Affine.scale(2)
    land = sieve((~np.isin(np.load(CACHE / "landcover_20m.npy", mmap_mode="r")[::2, ::2], (0, 7))).astype(np.uint8), 40)
    parts = [shape(g) for g, _ in shapes(land, mask=land == 1, transform=tr)]
    big = [parts[k].simplify(3e-4) for k in STRtree(parts).query(water, predicate="contains") if parts[k].area > 5e-6]   # ~0,05 km² altı atlanır
    print("eklenen yabancı ada", len(big))
    return big


def layers() -> list[tuple[str, int, gpd.GeoDataFrame]]:
    ln, shore = cut("lines", "lines", LINES), cut("shore", "multipolygons", "natural IN ('coastline', 'bay', 'strait')")
    poly, pts = _layer("multipolygons"), _layer("points")
    tags = ln.other_tags.fillna("")
    r = ln.assign(cls=ln.highway.str.removesuffix("_link").map(CLASS), ref=tag(tags, "ref"), tunnel=tag(tags, "tunnel"))
    r = r[r.cls.notna() & (r.tunnel.isna() | (r.tunnel == "no"))]
    road = lambda c: r[r.cls == c][["name", "ref", "geometry"]]
    # aynı yolun parçaları birleşir: yol numarası uzun çizgide okunur
    m = road("main").fillna("").groupby(["name", "ref"]).geometry.agg(lambda g: line_merge(unary_union(list(g)))).reset_index()
    main = gpd.GeoDataFrame(m, crs=ln.crs).explode(ignore_index=True).replace({"name": {"": None}, "ref": {"": None}})
    rivers = ln[ln.waterway.isin(["river", "canal"])][["name", "geometry"]]
    lakes = poly[(poly.natural == "water") | (poly.landuse == "reservoir")]
    salt = sea(ln[tag(tags, "natural") == "coastline"].geometry, shore[shore.natural == "coastline"].geometry)
    salt = salt.difference(unary_union(foreign_islands(salt)))
    water = gpd.GeoDataFrame({"kind": "sea"}, index=[0], geometry=[salt], crs=ln.crs)
    water = pd.concat([water, lakes.assign(kind="lake")[["kind", "geometry"]]]).explode(ignore_index=True)
    pt = pts[tag(pts.other_tags.fillna(""), "natural").isin(["bay", "strait"]) & pts.name.notna()]
    area = shore[(shore.natural != "coastline") & shore.name.notna()]
    pt = pd.concat([pt, area.set_geometry(area.representative_point())])
    return [("main", 6, main), ("minor", 9, road("minor")), ("street", 11, road("street")), ("track", 11, road("track")), ("river", 9, rivers),
            ("stream", 12, ln[ln.waterway == "stream"][["geometry"]].assign(k=1)), ("water", 6, water), ("bay", 10, pt[["name", "geometry"]])]


def mvt(db: sqlite3.Connection, table: str, parts: list[tuple[str, int, int, gpd.GeoDataFrame]]) -> None:
    """GDAL dosya başına bir katman yazar; karolar protobuf olduğu için katmanlar uç uca eklenerek birleşir."""
    tiles: dict[tuple, bytes] = {}
    with tempfile.TemporaryDirectory() as tmp:
        for name, zmin, zmax, g in parts:
            f = Path(tmp) / f"{name}.mbtiles"
            pyogrio.write_dataframe(g.to_crs(3857), f, driver="MVT", layer=name, encoding="utf-8", dataset_options={
                "FORMAT": "MBTILES", "MINZOOM": zmin, "MAXZOOM": zmax, "MAX_SIZE": 5_000_000, "MAX_FEATURES": 1_000_000})
            c = sqlite3.connect(f)
            size = 0
            for z, x, y, d in c.execute("SELECT zoom_level, tile_column, tile_row, tile_data FROM tiles"):
                d = gzip.decompress(d) if d[:2] == b"\x1f\x8b" else d
                key = (z, x, 2 ** z - 1 - y)                   # MBTiles satırları güneyden sayar
                tiles[key], size = tiles.get(key, b"") + d, size + len(d)
            c.close()
            print(f"{name}: {len(g)} öğe, {size / 1e6:.1f} MB (sıkışmamış)", flush=True)
    db.executemany("INSERT INTO tile VALUES (?,?,?,?,?)", [(table, *k, gzip.compress(d, 9, mtime=0)) for k, d in tiles.items()])


def vector(db: sqlite3.Connection) -> None:
    mvt(db, "vector", [(name, z, MAX_Z, g) for name, z, g in layers()])


# ---------- Fethiye ayrıntısı ve yer adları ----------
# etiket → (Türkçe tür, önem 0-3): önemli olan haritada önce görünür, aramada öne geçer
KINDS = {
    "amenity": {"hospital": ("Hastane", 0), "clinic": ("Sağlık ocağı, klinik", 0), "doctors": ("Doktor", 2), "dentist": ("Diş hekimi", 3), "pharmacy": ("Eczane", 1),
                "school": ("Okul", 0), "kindergarten": ("Anaokulu", 1), "university": ("Üniversite", 0), "college": ("Yüksekokul", 0), "library": ("Kütüphane", 1),
                "place_of_worship": ("Cami veya ibadet yeri", 1), "police": ("Polis, jandarma", 0), "townhall": ("Belediye, resmî bina", 0), "courthouse": ("Adliye", 0),
                "fuel": ("Akaryakıt", 1), "bus_station": ("Otogar", 0), "ferry_terminal": ("İskele", 0), "marketplace": ("Pazar yeri", 1), "post_office": ("Postane", 1),
                "bank": ("Banka", 2), "atm": ("ATM", 3), "restaurant": ("Restoran", 3), "cafe": ("Kafe", 3), "fast_food": ("Hızlı yemek", 3), "bar": ("Bar", 3), "pub": ("Bar", 3),
                "parking": ("Otopark", 2), "community_centre": ("Toplum merkezi", 1), "social_facility": ("Sosyal tesis", 1), "taxi": ("Taksi durağı", 2), "grave_yard": ("Mezarlık", 1)},
    "tourism": {"hotel": ("Otel", 2), "motel": ("Otel", 2), "guest_house": ("Pansiyon", 2), "hostel": ("Pansiyon", 2), "apartment": ("Apart", 2), "chalet": ("Bungalov", 2),
                "camp_site": ("Kamp yeri", 1), "caravan_site": ("Karavan yeri", 1), "attraction": ("Gezi yeri", 1), "viewpoint": ("Manzara noktası", 2), "museum": ("Müze", 1), "information": ("Bilgi noktası", 3)},
    "leisure": {"marina": ("Marina", 0), "stadium": ("Stadyum", 0), "sports_centre": ("Spor tesisi", 1), "pitch": ("Spor sahası", 2), "park": ("Park", 1), "beach_resort": ("Plaj", 1), "nature_reserve": ("Koruma alanı", 1)},
    "natural": {"beach": ("Plaj", 1), "peak": ("Tepe", 2), "spring": ("Su kaynağı", 2), "bay": ("Koy", 1), "cave_entrance": ("Mağara", 2)},
    "historic": {}, "healthcare": {}, "aeroway": {"aerodrome": ("Havalimanı", 0), "helipad": ("Helikopter pisti", 1)}, "shop": {}, "office": {}, "public_transport": {"platform": ("Durak", 3), "station": ("Durak", 2)}}
OTHER = {"historic": ("Tarihî yer", 1), "healthcare": ("Sağlık", 1), "shop": ("Mağaza", 3), "office": ("Ofis", 3)}
SHOPS = {"supermarket": ("Market", 2), "convenience": ("Market", 3), "bakery": ("Fırın", 3), "mall": ("Alışveriş merkezi", 1)}
LANDUSE = {"industrial": "work", "commercial": "work", "retail": "work", "military": "closed", "cemetery": "park", "recreation_ground": "park", "grass": "park", "quarry": "work"}
# Overture türü (parça eşleşir, sıra önemli) → (Türkçe tür, önem). Kaynak daha az denetli olduğu için önem en çok 1
OV_KINDS = [("animal|pet_|veterinar", "Veteriner, hayvan", 3), ("hospital", "Hastane", 1), ("dental|dentist", "Diş hekimi", 3), ("pharmacy", "Eczane", 1), ("medical|clinic|doctor|health_care|diagnostic", "Sağlık", 2),
            ("college|university", "Üniversite, yüksekokul", 1), ("preschool|day_care", "Anaokulu", 2), ("elementary_school|middle_school|high_school|^school", "Okul", 1), ("school|learning|education", "Kurs, eğitim", 3),
            ("worship|mosque|church", "Cami veya ibadet yeri", 1), ("fire_station", "İtfaiye", 1), ("police|law_enforcement", "Polis, jandarma", 1), ("government|civic|embassy|courthouse|town_hall", "Resmî kurum", 2), ("post_office", "Postane", 1),
            ("gas_station|fuel", "Akaryakıt", 1), ("airport", "Havalimanı", 2), ("marina|harbor", "Marina", 1), ("bus_|train|ferry", "Durak, otogar", 2), ("parking", "Otopark", 2),
            ("campground|rv_park", "Kamp yeri", 1), ("hotel|lodging|resort|hostel|motel|bed_and_breakfast|inn$", "Otel, konaklama", 2), ("beach", "Plaj", 2), ("mountain", "Tepe", 2), ("historic|monument|museum|landmark", "Tarihî yer, müze", 2),
            ("public_plaza", "Meydan", 2), ("park$", "Park", 2), ("cemetery", "Mezarlık", 1), ("sport|gym|stadium|swimming|fitness", "Spor", 3), ("shopping_mall", "Alışveriş merkezi", 2),
            ("restaurant|eatery|food_stand|pizz|kebab", "Restoran", 3), ("cafe|coffee|tea_room|dessert|ice_cream", "Kafe", 3), ("bar$|pub$|club|lounge|nightlife", "Bar, eğlence", 3), ("bakery", "Fırın", 3),
            ("food_and_beverage_store|grocery|convenience|supermarket|market$", "Market", 3), ("^atm", "ATM", 3), ("bank", "Banka", 2), ("factory|manufacturer|industrial", "Fabrika, imalat", 2), ("farm|agricult", "Çiftlik, tarım", 2),
            ("vehicle|auto|car_|tire", "Araç, servis", 3), ("store|shop|retail|dealer", "Mağaza", 3)]
UNSURE = " (yeri doğrulanmadı)"                                 # yalnız Overture'da olan kamu kurumu: aranır ama haritaya konmaz
PUBLIC = {"Hastane", "Sağlık", "Okul", "Anaokulu", "Üniversite, yüksekokul", "Polis, jandarma", "Resmî kurum", "Havalimanı", "Durak, otogar"}
AREAS = " OR ".join(f"{k} IS NOT NULL" for k in ("amenity", "building", "landuse", "leisure", "tourism", "shop", "office", "historic", "aeroway")) + " OR natural = 'beach'"


def house_no(tags: pd.Series) -> pd.Series:
    """Kapı no; alana telefon ya da açıklama yazılmışsa boş."""
    no = tag(tags, "addr:housenumber")
    return no.where(no.str.len() <= 8)


def pois() -> gpd.GeoDataFrame:
    """Bütün yer adları, iletişim bilgisi ayıklanmış."""
    g = _pois()
    for c in g.columns.intersection(["name", "addr"]):
        g[c] = g[c].map(search.without_contact, na_action="ignore")
    return g[g["name"].str.len() > 1].reset_index(drop=True)


def _pois() -> gpd.GeoDataFrame:
    """Adlı noktalar ve alanlar: name, kind (Türkçe), rank. OSM önce; Overture yalnız OSM'de benzer adla 150 m içinde olmayanı ekler."""
    pts, near, wide = _layer("points"), cut("fethiye_areas", "multipolygons", AREAS, FETHIYE), _layer("multipolygons")
    out = []
    for g in (pts, near, wide):
        g = g.copy()
        g["geometry"] = g.representative_point()
        tags = g.other_tags.fillna("")
        col = {k: g[k] if k in g else tag(tags, k) for k in KINDS}
        kind = pd.Series(None, index=g.index, dtype=object)
        for k, table in KINDS.items():
            table = table | (SHOPS if k == "shop" else {})
            kind = kind.where(kind.notna(), col[k].map(lambda v, t=table, k=k: t.get(v, OTHER.get(k)) if isinstance(v, str) else None))
        ok = kind.notna() & (g.name.notna() | (kind.str[1] == 0))   # adsız hastane, okul, otogar türüyle yazılır
        g, kind = g[ok], kind[ok]
        g["name"] = g.name.fillna(kind.str[0])
        out.append(gpd.GeoDataFrame({"name": g.name, "kind": kind.dropna().str[0], "rank": kind.dropna().str[1].astype(int)}, geometry=g.geometry, crs=g.crs))
    osm = pd.concat(out, ignore_index=True).to_crs(CRS)
    fs = pd.read_csv(STATIONS)
    fs = gpd.GeoDataFrame({"name": fs.name, "kind": np.where(fs.position.str.startswith(("osm", "overture")), "İtfaiye", "İtfaiye (yeri yaklaşık)"), "rank": 0}, geometry=gpd.points_from_xy(fs.lon, fs.lat), crs=4326).to_crs(CRS)
    osm = _unique(pd.concat([fs, osm], ignore_index=True))
    if not OVERTURE.exists():
        print("Overture dosyası yok: yalnız OSM adları")
        return osm.to_crs(4326)
    ov = gpd.read_parquet(OVERTURE).to_crs(CRS)
    ov = ov[(ov.confidence >= 0.8) & ov.category.notna() & (ov.status != "permanently_closed") & ~ov.category.isin(["military_site", "fire_station", "beach", "lake", "mountain", "island", "geographic_entities", "historic_site"])]   # itfaiye: kendi listemiz esas
    kind = pd.Series(None, index=ov.index, dtype=object)
    for pat, label, rank in OV_KINDS:
        kind = kind.mask(kind.isna() & ov.category.str.contains(pat.replace("(", "(?:")), (label, rank))
    kind = kind.map(lambda v: v if isinstance(v, tuple) else ("İşletme", 3))
    ov = gpd.GeoDataFrame({"name": ov["name"].str.strip(), "kind": kind.str[0].map(lambda k: k + UNSURE if k in PUBLIC else k), "rank": kind.str[1], "addr": ov.address.where(ov.address.fillna("").str.contains(r"\d"))}, geometry=ov.geometry, crs=CRS)
    ov = ov[ov["name"].str.len() < 70].sort_values("rank", kind="stable")
    both = _unique(pd.concat([osm, ov], ignore_index=True))
    print("yer adı: OSM", len(osm), "| Overture ile", len(both))
    return both.to_crs(4326)


def _unique(g: gpd.GeoDataFrame, within_m: float = 150) -> gpd.GeoDataFrame:
    """Yakında aynı ya da birbirini içeren ada sahip kayıtlardan ilki kalır."""
    key = [" ".join(search.tokens(n)) for n in g["name"]]
    xy = np.c_[g.geometry.x, g.geometry.y]
    keep = np.array([bool(k) for k in key])
    for a, b in sorted(cKDTree(xy).query_pairs(within_m)):
        if keep[a] and keep[b] and (key[a] in key[b] or key[b] in key[a]):
            keep[b] = False
    return g[keep].reset_index(drop=True)


def buildings() -> gpd.GeoDataFrame:
    """OSM binaları; OSM'nin çizmediği yerde Microsoft bina izleri."""
    a = cut("fethiye_areas", "multipolygons", AREAS, FETHIYE)
    osm = a[a.building.notna()]
    osm = gpd.GeoDataFrame({"k": np.where(osm.building == "greenhouse", "sera", "bina"), "no": house_no(osm.other_tags.fillna(""))}, geometry=osm.geometry, crs=a.crs)
    csv.field_size_limit(10 ** 9)
    ms = []
    for part in MS_PARTS:
        with gzip.open(next(MSB.glob(part + "*")), "rt", encoding="utf-8") as f:
            for line in f:
                g = json.loads(line)["geometry"]
                x, y = g["coordinates"][0][0]
                if FETHIYE[0] <= x <= FETHIYE[2] and FETHIYE[1] <= y <= FETHIYE[3]:
                    ms.append(shape(g))
    ms = gpd.GeoSeries(ms, crs=4326)
    hit = np.unique(STRtree(osm.geometry.to_numpy()).query(ms.to_numpy(), predicate="intersects")[0])
    water = next(g for n, _, g in layers() if n == "water").geometry.to_numpy()
    boat = np.unique(STRtree(water).query(ms.representative_point().to_numpy(), predicate="within")[0])   # denizdeki "binalar" teknedir
    ms = ms.drop(ms.index[np.union1d(hit, boat)])
    print("bina: OSM", len(osm), "| Microsoft'tan eklenen", len(ms), "| suda olduğu için atılan", len(boat))
    return pd.concat([osm, gpd.GeoDataFrame({"k": "bina", "no": None}, index=ms.index, geometry=ms)], ignore_index=True)


def detail(db: sqlite3.Connection) -> None:
    a = cut("fethiye_areas", "multipolygons", AREAS, FETHIYE)
    k = a.landuse.map(LANDUSE).fillna(a.leisure.map({"park": "park", "pitch": "pitch", "marina": "work", "stadium": "pitch"})).fillna(a.natural.map({"beach": "beach"}))
    k = k.fillna(a.aeroway.map({"aerodrome": "work"}))
    use = gpd.GeoDataFrame({"k": k}, geometry=a.geometry, crs=a.crs)[k.notna()]
    shown = pois().drop(columns="addr", errors="ignore")
    shown = shown[~shown.kind.str.endswith(UNSURE)]
    mvt(db, "detail", [("use", 13, 14, use), ("building", 14, 14, buildings()), ("poi", 13, 14, shown)])


def land(db: sqlite3.Connection) -> None:
    """10 m arazi örtüsü: her sınıfın yumuşatılmış payı karşılaştırılır, basamaklı kenar kalmaz (çözünürlük artmaz)."""
    lut = np.zeros(256, np.uint8)
    for a, b in CLASSES.items():
        lut[a] = b
    with rasterio.open(WC) as src:
        win = window_from_bounds(FETHIYE[0] - .01, FETHIYE[1] - .01, FETHIYE[2] + .01, FETHIYE[3] + .01, src.transform).round_offsets().round_lengths()
        lc, tr = lut[src.read(1, window=win)], src.window_transform(win)
    half, n = 20037508.342789244, 2 ** 14
    (x0, y0), (x1, y1) = _tile_xy(14, FETHIYE[0], FETHIYE[3]), _tile_xy(14, FETHIYE[2], FETHIYE[1])
    x0, y0, x1, y1 = x0 + x0 % 2, y0 + y0 % 2, x1 - (x1 + 1) % 2, y1 - (y1 + 1) % 2   # z13 karoları tam dolsun
    px = 2 * half / n / 256
    dst = Affine(px, 0, -half + x0 * px * 256, 0, -px, half - y0 * px * 256)
    size = ((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256)
    best, cls = np.zeros(size, np.float32), np.zeros(size, np.uint8)
    for c in range(1, 8):
        share, w = gaussian_filter((lc == c).astype(np.float32), 1.0), np.zeros(size, np.float32)
        reproject(share, w, src_transform=tr, src_crs=4326, dst_transform=dst, dst_crs=3857, resampling=Resampling.bilinear)
        cls[w > best], best = c, np.maximum(best, w)
    rows = []
    for z, a in ((14, cls), (13, cls[::2, ::2])):
        for i in range(0, a.shape[0], 256):
            for j in range(0, a.shape[1], 256):
                im = Image.fromarray(a[i:i + 256, j:j + 256], "P")
                im.putpalette([v for q in range(8) for v in (q, q, q)])
                f = io.BytesIO()
                im.save(f, "PNG", optimize=True, bits=4)
                rows.append((z, (x0 >> (14 - z)) + j // 256, (y0 >> (14 - z)) + i // 256, f.getvalue()))
    db.executemany("INSERT INTO tile VALUES ('land',?,?,?,?)", rows)
    print("ayrıntılı arazi sınırı", [round(v, 4) for v in _corner(x0, y1 + 1)] + [round(v, 4) for v in _corner(x1 + 1, y0)])


def _corner(x: int, y: int, z: int = 14) -> tuple[float, float]:
    return x / 2 ** z * 360 - 180, float(np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * y / 2 ** z)))))


def index(db: sqlite3.Connection) -> None:
    """Arama dizini. Sokaklar aynı ad ve mahallede tek kayıtta toplanır; mahalle, en yakın yerleşim adıdır."""
    info = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))
    pl = pd.DataFrame([p[:5] for p in info["places"]], columns=["name", "kind", "x", "y", "district"])
    pl["district"] = pl.district.fillna("il dışı")
    tree = cKDTree(gpd.GeoSeries(gpd.points_from_xy(pl.x, pl.y), crs=4326).to_crs(CRS).get_coordinates())

    def area(g: gpd.GeoSeries) -> pd.Series:
        n = pl.iloc[tree.query(g.to_crs(CRS).get_coordinates())[1]]
        return pd.Series([a if a == d else f"{a}, {d}" for a, d in zip(n["name"], n.district, strict=True)], index=g.index)
    label = {"city": "Şehir", "town": "İlçe merkezi", "village": "Mahalle", "suburb": "Mahalle", "quarter": "Mahalle", "neighbourhood": "Mahalle, mevki", "hamlet": "Mezra"}
    rows = [(n, label[k], d, x, y, -2 if k in ("city", "town") else -1) for n, k, x, y, d in pl.itertuples(index=False)]
    rows += [(n, "Mevki", None, x, y, 1) for n, x, y in info["spots"]]
    ln = cut("lines", "lines", LINES)
    st = ln[ln.highway.notna() & ln.name.notna()][["name", "highway", "geometry"]].reset_index(drop=True)
    st["area"] = area(gpd.GeoSeries(st.to_crs(CRS).interpolate(0.5, normalized=True), crs=CRS))
    for (name, a), g in st.groupby(["name", "area"]):
        mid = g.geometry.iloc[int(g.length.argmax())].interpolate(0.5, normalized=True)
        low = name.lower()
        rows.append((name, "Cadde" if "cad" in low else "Bulvar" if "bulv" in low else "Sokak" if "sok" in low else "Yol", a, mid.x, mid.y, 1))
    for g in (_layer("points"), cut("fethiye_areas", "multipolygons", AREAS, FETHIYE)):
        t = g.other_tags.fillna("")
        no, street = house_no(t), tag(t, "addr:street")
        h = gpd.GeoDataFrame({"t": street + " No " + no}, geometry=g.representative_point(), crs=g.crs)[no.notna() & street.notna()]
        rows += [(n, "Adres", a, q.x, q.y, 2) for n, a, q in zip(h.t, area(h.geometry), h.geometry, strict=True)]
    po = pois()
    po["area"] = area(po.geometry)
    if "addr" in po:                                           # "Çarşı Cd. No:89, Fethiye" → yalnız sokak ve no; mahalle zaten yazılı
        ad = po.addr.str.split(",").str[0].str.strip()
        po["area"] = (ad + " · " + po["area"]).where(ad.notna() & (ad.str.len() < 60) & ad.fillna("").str.contains(r"\d"), po["area"])
    rows += [(n, k, a, q.x, q.y, r) for n, k, r, a, q in zip(po["name"], po.kind, po["rank"], po["area"], po.geometry, strict=True)]
    db.execute("DROP TABLE IF EXISTS place")
    db.execute("DROP TABLE IF EXISTS place_fts")
    for q in search.SCHEMA.strip().split(";\n"):
        db.execute(q)
    for i, (n, k, a, x, y, r) in enumerate(rows, 1):
        norm = " ".join(search.tokens(n))
        db.execute("INSERT INTO place VALUES (?,?,?,?,?,?,?,?)", (i, n, norm, k, a, round(x, 5), round(y, 5), r))
        db.execute("INSERT INTO place_fts(rowid, text) VALUES (?,?)", (i, " ".join([norm, *search.tokens(k), *search.tokens(a or "")])))
    print("arama dizini", len(rows), "kayıt", pd.Series([r[1] for r in rows]).value_counts().head(12).to_dict())


def fetch(url: str) -> bytes:
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "offline-map-build"}), timeout=30) as r:
                return r.read()
        except OSError:
            if i == 3:
                raise
            time.sleep(2 ** i)
    raise AssertionError


def dem_tile(job: tuple[int, int, int]) -> tuple:
    a = np.array(Image.open(io.BytesIO(fetch(DEM.format(*job)))).convert("RGB"))
    a[..., 2] &= 128                                           # 0,5 m adım: dosya üçte bire iner
    f = io.BytesIO()
    Image.fromarray(a).save(f, "WEBP", lossless=True, quality=90, method=5)
    return (*job, f.getvalue())


def dem(db: sqlite3.Connection) -> None:
    jobs = []
    for z in range(6, 13):
        (x0, y0), (x1, y1) = _tile_xy(z, BBOX[0], BBOX[3]), _tile_xy(z, BBOX[2], BBOX[1])
        jobs += [(z, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    with ThreadPoolExecutor(8) as ex:
        db.executemany("INSERT INTO tile VALUES ('dem',?,?,?,?)", ex.map(dem_tile, jobs))


def fonts() -> None:
    for face in ("Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic"):
        (FONTS / face).mkdir(parents=True, exist_ok=True)
        for r in ("0-255", "256-511", "8192-8447"):            # Latin, Türkçe harfler, noktalama
            (FONTS / face / f"{r}.pbf").write_bytes(fetch(GLYPHS.format(urllib.parse.quote(face), r)))


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", choices=["vector", "detail", "land", "yer", "dem", "yazi"], action="append")
    only = ap.parse_args().only
    if not only or "yazi" in only:
        fonts()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(OUT)
    db.execute("CREATE TABLE IF NOT EXISTS tile (layer TEXT, z INT, x INT, y INT, data BLOB, PRIMARY KEY (layer, z, x, y)) WITHOUT ROWID")
    db.execute("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)")
    db.executemany("INSERT OR REPLACE INTO meta VALUES (?,?)", [("osm_date", OSM_DATE), ("bbox", ",".join(map(str, BBOX)))])
    db.commit()
    for name, fn in (("vector", vector), ("detail", detail), ("land", land), ("yer", index), ("dem", dem)):
        if not only or name in only:
            with db:                                           # yarıda kalırsa eski karolar durur
                db.execute("DELETE FROM tile WHERE layer = ?", (name,))
                fn(db)
    db.execute("VACUUM")
    print("katman, karo, MB, en büyük KB")
    for row in db.execute("SELECT layer, count(*), round(sum(length(data)) / 1e6, 1), max(length(data)) / 1024 FROM tile GROUP BY layer"):
        print(*row)
    db.close()
    print(OUT, round(OUT.stat().st_size / 1e6, 1), "MB")


if __name__ == "__main__":
    main()
