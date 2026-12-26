"""Haritanın ek katmanları: eczane, akaryakıt, polis ve jandarma, liman ve iskele, market, kamp yeri, köprü, helikopterin inebileceği yerler ve nüfus yoğunluğu.

Kaynak OpenStreetMap (build_pilot_map.py ve build_roads.py'nin kestiği parçalar) ve Meta HRSL nüfus noktaları.
Az kaydı olan tür alınmaz: Fethiye'de 1 hidrant kayıtlı; harita "yok" sanılır.
Çıktı: web/public/pilot/yerler.json, web/public/pilot/bilgi.json (işarete dokununca açılan kartın bilgisi), web/public/pilot/nufus.png. Kullanım: python scripts/build_layers.py
"""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import shapely
from check_coast import coast
from check_flood import cells
from PIL import Image
from pyproj import Transformer
from scipy.spatial import cKDTree
from shapely.geometry import Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
CACHE, OUT, CRS = ROOT / "data/processed/pilot", ROOT / "web/public/pilot", "EPSG:32635"
BOX = (27.070312, 36.244273, 29.882812, 37.71859)            # öbür katman resimleriyle aynı çerçeve
WIDTH = 1024                                                  # hücre yaklaşık 245 m
LEVELS = [(100, (246, 193, 220)), (500, (229, 127, 181)), (2000, (184, 56, 127)), (5000, (109, 15, 74))]   # km² başına kişi
PBF, BBOX = ROOT / "data/raw/osm/turkey-261219.osm.pbf", (27.15, 36.25, 29.85, 37.65)
NAMES = {"Mugla Sitki Kocman Universitesi Spor Sahasi Stadyum": "Muğla Sıtkı Koçman Üniversitesi sahası", "Göltürkbükü Tt Arena Stadı": "Göltürkbükü Stadı"}   # işletme listesindeki bozuk yazımlar
PADS = {"Kozağaç": "Babadağ tepesi"}                          # adsız pist: yamaç paraşütü kalkış alanının (1900 m) yanında
FIELD_M = 50                                                 # sahanın dar kenarı: FAA büyük helikopter için 37 m boş alan ister, tel ve direk payı eklendi
ROADS = ["trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "trunk_link", "primary_link", "secondary_link"]


DAYS = {"Mo": "Pazartesi", "Tu": "Salı", "We": "Çarşamba", "Th": "Perşembe", "Fr": "Cuma", "Sa": "Cumartesi", "Su": "Pazar"}
MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"]
SURFACE = {"concrete": "beton", "asphalt": "asfalt", "metal": "metal", "grass": "çim", "artificial_turf": "sentetik çim"}


def phone(v) -> str | None:
    """Yalnız sabit hat, 444 ve 0850: cep numarası kişiye ait olabilir, alınmaz."""
    n = re.sub(r"\D", "", str(v).split(";")[0]) if isinstance(v, str) else ""
    if re.fullmatch(r"444\d{4}", n):
        return f"{n[:3]} {n[3:5]} {n[5:]}"
    m = re.fullmatch(r"(?:0090|90|0)?((?:[234]\d\d|850)\d{7})", n)
    return f"0{m[1][:3]} {m[1][3:6]} {m[1][6:8]} {m[1][8:]}" if m else None


def hours(v) -> str | None:
    """Basit saatler çevrilir; karışık olanlar yanlış okunmasın diye alınmaz."""
    if v == "24/7":
        return "24 saat açık"
    m = re.fullmatch(r"(?:([A-Z][a-z])(?:-([A-Z][a-z]))? )?(\d\d:\d\d)-(\d\d:\d\d)", v) if isinstance(v, str) else None
    if not m or not {m[1], m[2]} <= {None, *DAYS}:
        return None
    day = "Her gün" if (m[1], m[2]) in ((None, None), ("Mo", "Su")) else DAYS[m[1]] + (f"-{DAYS[m[2]]}" if m[2] else "")
    return f"{day} {m[3]}-{m[4]}"


def _tag(tags: pd.Series, key: str) -> pd.Series:
    return tags.fillna("").str.extract(f'"{key}"=>"([^"]*)"')[0]


def _thin(g: gpd.GeoDataFrame, metres: float) -> gpd.GeoDataFrame:
    """Aynı yerin yinelenen kayıtları: önce adı olan kalır."""
    g = g.assign(_n=g["name"].isna()).sort_values("_n", kind="stable")
    xy = np.c_[g.geometry.x, g.geometry.y]
    keep = np.ones(len(g), bool)
    for i, near in enumerate(cKDTree(xy).query_ball_point(xy, metres)):
        if keep[i]:
            keep[[j for j in near if j > i]] = False
    return g[keep]


def places(area) -> dict[str, list]:
    p, m = (pyogrio.read_dataframe(CACHE / f"mugla_{n}.gpkg").to_crs(CRS) for n in ("points", "multipolygons"))
    m["geometry"] = m.representative_point()
    p["amenity"] = _tag(p.other_tags, "amenity")
    both = pd.concat([d.assign(shop=d["shop"] if "shop" in d else _tag(d.other_tags, "shop"), leisure=d["leisure"] if "leisure" in d else _tag(d.other_tags, "leisure"),
                               tourism=d["tourism"] if "tourism" in d else _tag(d.other_tags, "tourism"))[["name", "amenity", "shop", "leisure", "tourism", "geometry"]] for d in (p, m)])
    lines = pyogrio.read_dataframe(CACHE / "mugla_lines.gpkg", columns=["name", "highway", "man_made", "other_tags"]).to_crs(CRS)
    pier = lines[lines.man_made == "pier"].copy()
    bridge = lines[lines.highway.isin(ROADS) & lines.other_tags.fillna("").str.contains('"bridge"=>"(?!no)')].copy()
    ref = _tag(bridge.other_tags, "ref")
    bridge["name"] = [" ".join(x for x in (a, b) if isinstance(x, str)) or None for a, b in zip(ref, bridge["name"], strict=True)]
    for g in (pier, bridge):
        g["geometry"] = g.interpolate(0.5, normalized=True)
    kinds = {
        "pharmacy": (both[both.amenity == "pharmacy"], 30), "fuel": (both[both.amenity == "fuel"], 60), "police": (both[both.amenity == "police"], 60),
        "harbour": (pd.concat([both[(both.amenity == "ferry_terminal") | (both.leisure == "marina")], pier]), 200),
        "market": (both[both.shop == "supermarket"], 30), "camp": (both[both.tourism == "camp_site"], 60), "bridge": (bridge, 80)}
    out = {}
    for k, (g, metres) in kinds.items():
        g = gpd.GeoDataFrame(g[["name", "geometry"]], crs=CRS)
        g = _thin(g[g.within(area.buffer(1500) if k == "harbour" else area)], metres).to_crs(4326)
        out[k] = [[None if pd.isna(n) else n, round(q.x, 5), round(q.y, 5)] for n, q in zip(g["name"], g.geometry, strict=True)]
    return out


def _open() -> gpd.GeoDataFrame:
    f = CACHE / "mugla_open.gpkg"                              # ülke dosyasını taramak ~3 dk: parça bir kez kesilir
    if not f.exists():
        pyogrio.read_dataframe(PBF, layer="multipolygons", bbox=BBOX, where="leisure IN ('pitch','stadium') OR aeroway = 'helipad'").to_file(f)
    g = pyogrio.read_dataframe(f).to_crs(CRS)
    g["geometry"] = g.make_valid()
    return g


def _groups(g: gpd.GeoDataFrame, metres: float) -> list[gpd.GeoDataFrame]:
    """Birbirine yakın alanlar tek işaret olur."""
    if g.empty:
        return []
    part = g.representative_point().buffer(metres / 2).union_all()
    parts = list(part.geoms) if hasattr(part, "geoms") else [part]
    return [g[g.representative_point().within(p)] for p in parts]


def pad_name(name: str) -> str:
    """OSM adı → ekranda okunan ad: "Göcek Yangın Helikopter Helipad 1" → "Göcek yangın helikopteri pisti"."""
    n = re.sub(r"\s*(Helipad|Heliport)(\s+\d+)?$", "", name).strip()
    fire = re.sub(r"\s+Yangın (Helikopter|Yönetim Merkezi)$", "", n)
    return f"{fire} yangın helikopteri pisti" if fire != n else f"{n} {'pisti' if 'Hastanesi' in n else 'helikopter pisti'}"


def _pad_facts(q: gpd.GeoDataFrame) -> dict:
    first = lambda k: next(iter(_tag(q.other_tags, k).dropna()), None)
    ton, lit, owner = first("maxweight"), first("lit"), first("operator")
    return {"f": [x for x in (f"Yan yana {len(q)} pist" if len(q) > 1 else None, f"Zemini {SURFACE[first('surface')]}" if first("surface") in SURFACE else None,
                              f"En çok {ton[:-2].replace('.', ',')} tonluk helikopter" if ton and ton.endswith(" t") else None, {"yes": "Gece ışığı var", "no": "Gece ışığı yok"}.get(lit), f"İşleten: {owner}" if owner else None) if x],
            "t": phone(first("contact:phone") or first("phone"))}


def heli(area, info: dict) -> tuple[list[list], list[dict]]:
    """[ad, boylam, enlem] pist; dördüncü değer 1 ise pist değil, ölçüsü uyan futbol sahası. Askerî ve çatı pistleri alınmaz. İkinci dönen: kart bilgisi."""
    g = _open()
    g = g[g.representative_point().within(area)]
    settled = gpd.GeoSeries(gpd.points_from_xy([p[2] for p in info["places"]], [p[3] for p in info["places"]]), crs=4326).to_crs(CRS)
    near = lambda p: info["places"][int(settled.distance(p).to_numpy().argmin())][0]
    out = []
    pads = g[g.aeroway == "helipad"]
    army = pads[pads.military.notna()].representative_point()
    hidden = pads.military.notna() | _tag(pads.other_tags, "operator").fillna("").str.contains("Jandarma") | _tag(pads.other_tags, "rooftop").eq("yes") | (pads["name"].isna() & pads.distance(army.union_all() if len(army) else Polygon()).lt(1500))
    for q in _groups(pads[~hidden], 400):
        names = [n for n in q["name"].dropna() if not n.isdigit()]
        p = q.loc[q["name"].isin(names)].representative_point().iloc[0] if names else q.representative_point().iloc[0]
        out.append([pad_name(names[0]) if names else f"{PADS.get(near(p), near(p) + ' yakını')} helikopter pisti", p, 0, _pad_facts(q)])
    box = [shapely.minimum_rotated_rectangle(x) for x in g.geometry]
    narrow = np.array([min(np.hypot(*np.subtract(c[i], c[i + 1])) for i in (0, 1)) for c in (b.exterior.coords[:] for b in box)])
    full = g.geometry.area.to_numpy() / np.array([b.area for b in box])
    g["wide"], g["long"] = narrow, [max(np.hypot(*np.subtract(c[i], c[i + 1])) for i in (0, 1)) for c in (b.exterior.coords[:] for b in box)]
    field = g[g.leisure.isin(["pitch", "stadium"]) & (narrow >= FIELD_M - 0.5) & (full > 0.85) & (g.sport.isna() | g.sport.fillna("").str.contains("soccer"))]
    shop = gpd.read_parquet(ROOT / "data/raw/overture/mugla_places.parquet", columns=["name", "category", "geometry"])
    shop = shop[shop.category.isin(["stadium_arena", "sport_field"]) & shop["name"].fillna("").str.contains("Stad")].to_crs(CRS)
    with (ROOT / "data/reference/mugla_helicopter_landings.csv").open(encoding="utf-8") as f:
        used = list(csv.DictReader(f))
    seen = gpd.GeoSeries(gpd.points_from_xy([float(u["lon"]) for u in used], [float(u["lat"]) for u in used]), crs=4326).to_crs(CRS)
    for q in _groups(field, 160):
        pitch = q[q.leisure == "pitch"] if (q.leisure == "pitch").any() else q
        p, names = pitch.representative_point().iloc[0], [n for n in q["name"].dropna() if "Salon" not in n]
        k = int(seen.distance(p).to_numpy().argmin())
        landed = seen.distance(p).iloc[k] < 160
        close = shop[shop.distance(p) < 100]
        name = used[k]["name"] if landed else names[0] if names else NAMES.get(close["name"].iloc[0], close["name"].iloc[0]) if len(close) else f"{near(p)} futbol sahası"
        soil = next(iter(_tag(pitch.other_tags, "surface").dropna()), None)
        facts = [f"{'Saha' if pitch is not q or (q.leisure == 'pitch').all() else 'Stat alanı'} yaklaşık {pitch.wide.iloc[0]:.0f} x {pitch.long.iloc[0]:.0f} metre"] + ([f"Zemini {SURFACE[soil]}"] if soil in SURFACE else [])
        if landed:
            y, m, *d = used[k]["date"].split("-")
            facts.append(f"{f'{int(d[0])} ' if d else ''}{MONTHS[int(m) - 1]} {y}: {used[k]['use']}")
        out.append([name + (", helikopter indi" if landed else ""), p, 1, {"f": facts} | ({"u": used[k]["source"]} if landed else {})])
    ll = gpd.GeoSeries([x[1] for x in out], crs=CRS).to_crs(4326)
    return [[n, round(q.x, 5), round(q.y, 5)] + ([1] if s else []) for (n, _, s, _), q in zip(out, ll, strict=True)], [x[3] for x in out]


def details(sites: dict[str, list], pads: list[dict]) -> dict[str, dict]:
    """Yer → {k: tür, t: telefon, h: çalışma saati, f: bilgiler, u: haber, w: alçak kıyıda}. Kaydı olmayan yer yazılmaz."""
    p, m = (pyogrio.read_dataframe(CACHE / f"mugla_{n}.gpkg").to_crs(CRS) for n in ("points", "multipolygons"))
    m["area_m2"] = m.area
    m["geometry"] = m.representative_point()
    line = pyogrio.read_dataframe(CACHE / "mugla_lines.gpkg", columns=["name", "highway", "man_made", "other_tags"]).to_crs(CRS)
    line = line[(line.man_made == "pier") | (line.highway.isin(ROADS) & line.other_tags.fillna("").str.contains('"bridge"=>"(?!no)'))].copy()
    line["length_m"] = line.length
    line["geometry"] = line.interpolate(0.5, normalized=True)
    line["name"] = line["name"].where(line.man_made == "pier")       # köprünün ekrandaki adı yoldan gelir: yalnız yerine bakılır
    a = pd.concat([p, m, line], ignore_index=True)
    for k in ("amenity", "leisure", "phone", "contact:phone", "opening_hours", "operator", "brand", "emergency"):
        tag = _tag(a.other_tags, k)
        a[k] = a[k].where(a[k].notna(), tag) if k in a else tag
    tree = cKDTree(np.c_[a.geometry.x, a.geometry.y])
    low, sea, _, d = coast()
    out: dict[str, dict] = {}
    for key, rows in sites.items():
        xy = gpd.GeoSeries(gpd.points_from_xy([x[1] for x in rows], [x[2] for x in rows]), crs=4326).to_crs(CRS)
        r, c = cells(np.array([x[1] for x in rows], float), np.array([x[2] for x in rows], float), d)
        wet = (low | sea)[r, c]
        out[key] = {}
        for i, (row, q) in enumerate(zip(rows, xy, strict=True)):
            v = dict(pads[i]) if key == "heli" else {"f": []}
            if key not in ("heli", "fire_station"):                    # itfaiye resmî listeden: haritadaki kayıtla eşlenmez, 112 aranır
                near = [j for j in tree.query_ball_point([q.x, q.y], 3) if key == "bridge" or a["name"].iat[j] == row[0] or (row[0] is None and pd.isna(a["name"].iat[j]))]
                if key == "bridge":
                    near = [j for j in near if pd.notna(a["length_m"].iat[j]) and a["man_made"].iat[j] != "pier"]
                if near:
                    o = a.loc[near[0]]
                    has = lambda k, o=o: isinstance(o[k], str)
                    v["t"], v["h"] = phone(o["phone"]) or phone(o["contact:phone"]), hours(o["opening_hours"]) if key != "school" else None
                    if key == "hospital":
                        v["k"] = "Hastane" if o["amenity"] == "hospital" else "Poliklinik veya sağlık ocağı"
                        v["f"] += [{"yes": "Acil servisi var", "no": "Acil servisi yok"}[o["emergency"]]] if o["emergency"] in ("yes", "no") else []
                    if key == "harbour":
                        v["k"] = "Feribot iskelesi" if o["amenity"] == "ferry_terminal" else "Marina" if o["leisure"] == "marina" else "İskele"
                    if key == "bridge":
                        v["f"].append(f"Uzunluğu yaklaşık {max(1, round(o['length_m']))} metre")
                    if key == "pond" and pd.notna(o["area_m2"]):
                        ha = o["area_m2"] / 1e4
                        v["f"].append(f"Yaklaşık {ha:.0f} hektar" if ha >= 10 else f"Yaklaşık {ha:.1f} hektar".replace(".", ","))
                    if key == "fuel" and has("brand") and o["brand"].lower() not in str(row[0]).lower():
                        v["f"].append(o["brand"])
                    if key in ("hospital", "lookout", "harbour", "police") and has("operator"):
                        v["f"].append(f"İşleten: {o['operator']}")
            if wet[i] and key not in ("pond", "harbour"):
                v["w"] = 1
            if v := {k: x for k, x in v.items() if x}:
                out[key][f"{row[1]},{row[2]}".replace(".0,", ",").removesuffix(".0")] = v
    return out


def density() -> Image.Image:
    z = np.load(CACHE / "hrsl_points.npz")
    lon, lat = Transformer.from_crs(CRS, 4326, always_xy=True).transform(*z["xy"].T)
    y = lambda v: np.log(np.tan(np.pi / 4 + np.radians(v) / 2))     # harita Mercator: satırlar enlemle doğrusal değil
    height = round(WIDTH * (y(BOX[3]) - y(BOX[1])) / np.radians(BOX[2] - BOX[0]))
    c, r = ((lon - BOX[0]) / (BOX[2] - BOX[0]) * WIDTH).astype(int), ((y(BOX[3]) - y(lat)) / (y(BOX[3]) - y(BOX[1])) * height).astype(int)
    ok = (c >= 0) & (c < WIDTH) & (r >= 0) & (r < height)
    n = np.zeros((height, WIDTH))
    np.add.at(n, (r[ok], c[ok]), z["n"][ok])
    side = (BOX[2] - BOX[0]) / WIDTH * 111.32 * np.cos(np.radians(37.0))
    img = Image.fromarray(np.digitize(n / side**2, [a for a, _ in LEVELS]).astype(np.uint8), "P")
    img.putpalette([0, 0, 0, *(v for _, rgb in LEVELS for v in rgb)])
    return img


def main() -> None:
    info = json.loads((OUT / "harita.json").read_text(encoding="utf-8"))
    rings = [Polygon(r).buffer(0) for d in info["districts"] for r in d["rings"]]
    area = gpd.GeoSeries([unary_union(rings)], crs=4326).to_crs(CRS).iloc[0]
    sites, pads = heli(area, info)
    out = places(area) | {"heli": sites}
    more = details(info["facilities"] | out, pads)
    (OUT / "bilgi.json").write_text(json.dumps(more, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print({k: {f: sum(f in x for x in v.values()) for f in "kthfuw"} for k, v in more.items()})
    (OUT / "yerler.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    density().save(OUT / "nufus.png", optimize=True, transparency=0)
    fethiye = gpd.GeoSeries([unary_union([Polygon(r).buffer(0) for d in info["districts"] if d["name"] == "Fethiye" for r in d["rings"]])], crs=4326).iloc[0]
    print({k: (len(v), int(gpd.GeoSeries(gpd.points_from_xy([x[1] for x in v], [x[2] for x in v])).within(fethiye).sum())) for k, v in out.items()})
    print([(f, (OUT / f).stat().st_size // 1024) for f in ("yerler.json", "bilgi.json", "nufus.png")], "KB")


if __name__ == "__main__":
    main()
