"""Yol ağı: OpenStreetMap yollarından kavşak-kenar ağı → src/saat72/api/yollar.json.gz

Kavşaklar çizgilerin ortak köşeleridir (OSM'de kesişen yollar aynı düğümü paylaşır; üst geçitler paylaşmaz). Ara köşeler
kenarın çizgisine katılır. Veri alanının dışına çıkan yollar tek "dışarı" düğümüne bağlanır: sınırdaki köy, veri bittiği için
tek çıkışlı sayılmaz. Yaya yolu, patika, merdiven, inşaat hâlindeki ve özel yollar alınmaz.
Önce: python -I scripts/build_basemap.py (yol parçasını keser), scripts/build_pilot_map.py (yerleşimler).
Kullanım: python -I scripts/build_roads.py
"""

from __future__ import annotations

import gzip
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import pyogrio
from scipy.spatial import cKDTree
from shapely import get_coordinates, simplify
from shapely.geometry import LineString

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from build_pilot_map import BBOX, CACHE, OSM_DATE

from saat72.api import roads

USED = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service", "road", "track"}
LEVEL = {**dict.fromkeys(["motorway", "trunk", "primary", "secondary"], 0), **dict.fromkeys(["tertiary", "unclassified"], 1)}      # diğerleri 2: sokak
RADIUS_M, FAR_M = 400, 1500                        # yerleşim merkezinin çevresi; orada kavşak yoksa en yakın yol noktası


def slim(n: int, edges: list, places: list, out_node: int) -> None:
    """Yerleşim kavşaklarından gereksiz olanları düşürür: çıkmaz sokağın ucu, komşusu aynı yerleşimdeyse sonucu değiştirmez."""
    owner = [set() for _ in range(n)]
    for k, p in enumerate(places):
        for v in p[3]:
            owner[v].add(k)
    at = [[] for _ in range(n)]
    for i, e in enumerate(edges):
        if e[0] != e[1]:
            at[e[0]].append(i)
            at[e[1]].append(i)
    live, left = [e[0] != e[1] for e in edges], [len(a) for a in at]
    todo = [v for v in range(n) if left[v] == 1]
    while todo:
        v = todo.pop()
        i = next((i for i in at[v] if live[i]), None)
        if i is None or v == out_node or edges[i][2]:
            continue
        w = edges[i][0] + edges[i][1] - v
        if not owner[v] <= owner[w]:
            continue
        owner[v].clear()
        live[i] = False
        left[w] -= 1
        if left[w] == 1:
            todo.append(w)
    for k, p in enumerate(places):
        p[3] = [v for v in p[3] if k in owner[v]]


def main() -> None:
    g = pyogrio.read_dataframe(CACHE / "mugla_lines.gpkg", where="highway IS NOT NULL", columns=["name", "highway", "other_tags"])
    cls = g.highway.str.removesuffix("_link")
    t = g.other_tags.fillna("")
    shut = t.str.contains(r'"(?:access|motor_vehicle|vehicle)"=>"(?:private|no|forestry|agricultural)"') & ~cls.eq("track") | t.str.contains(r'"access"=>"private"')
    g = g[cls.isin(USED) & ~shut].reset_index(drop=True)
    cls = g.highway.str.removesuffix("_link")
    ref = g.other_tags.fillna("").str.extract(r'"ref"=>"([^"]*)"')[0]
    trail = g.name.fillna("").str.contains(r"Likya Yolu|Lycian|Karia Yolu|Carian|^Way to", case=False)      # yürüyüş rotası adı, yolun adı değil
    name = g.name.mask(trail).fillna(ref).fillna("")
    names = ["", *sorted(set(name) - {""})]
    name_no = name.map({n: i for i, n in enumerate(names)}).to_numpy()
    xy, li = get_coordinates(g.geometry.to_numpy(), return_index=True)
    _, first, node = np.unique(np.round(xy * 1e7).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    node, pos = node.ravel(), xy[first]
    track, level = cls.eq("track").to_numpy(), cls.map(LEVEL).fillna(2).to_numpy(int)
    out_box = (pos[:, 0] < BBOX[0]) | (pos[:, 0] > BBOX[2]) | (pos[:, 1] < BBOX[1]) | (pos[:, 1] > BBOX[3])

    # yerleşim başına kavşaklar: önce en yakın araç yolu köşesi korunur
    info = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))
    k = np.array([np.cos(np.radians(37)) * 111320, 111320])
    paved = np.unique(node[~track[li]])
    tree = cKDTree(pos[paved] * k)
    pl = [p for p in info["places"] if p[4]]
    d, i = tree.query(np.array([p[2:4] for p in pl]) * k)
    centre = paved[i]

    seg_a, seg_b = node[:-1][li[:-1] == li[1:]], node[1:][li[:-1] == li[1:]]
    deg = np.bincount(np.r_[seg_a, seg_b], minlength=len(pos))
    kinds = np.zeros(len(pos), np.int8)            # toprak yolun araç yoluna bağlandığı yer de düğümdür
    np.bitwise_or.at(kinds, node, np.where(track[li], 2, 1).astype(np.int8))
    keep = (deg != 2) | (kinds == 3) | out_box
    keep[centre] = True

    adj = defaultdict(list)                        # köşe → (komşu, çizgi)
    for a, b, w in zip(seg_a.tolist(), seg_b.tolist(), li[:-1][li[:-1] == li[1:]].tolist(), strict=True):
        if a != b:
            adj[a].append((b, w))
            adj[b].append((a, w))
    ids, edges, done = {}, [], set()
    no = lambda v: ids.setdefault("out" if out_box[v] else v, len(ids))
    out_node = no(int(np.flatnonzero(out_box)[0]))
    for s in np.flatnonzero(keep).tolist():
        for b, w in adj[s]:
            if (s, b, w) in done:
                continue
            path, prev, cur, by = [s, b], s, b, defaultdict(float)
            by[name_no[w]] += np.hypot(*((pos[s] - pos[b]) * k))
            done.add((s, b, w))
            while not keep[cur]:
                step = [(x, v) for x, v in adj[cur] if x != prev]
                if not step:
                    break
                nxt, v = step[0]
                by[name_no[v]] += np.hypot(*((pos[cur] - pos[nxt]) * k))
                prev, cur, w = cur, nxt, v
                path.append(cur)
            done.add((cur, prev, w))
            if out_box[s] and out_box[cur]:
                continue
            c = simplify(LineString(pos[path]), 0.00008)
            c = np.round(get_coordinates(c) * 1e5).astype(int)
            flat = np.r_[c[:1], np.diff(c, axis=0)].ravel().tolist()
            edges.append([no(s), no(cur), int(track[w]), int(max(by, key=by.get)), flat, int(level[w])])

    kept = np.array([v for v in ids if v != "out"])
    on_road = np.isin(kept, paved)
    near = cKDTree(pos[kept[on_road]] * k)
    places = []
    for p, c, dist in zip(pl, centre.tolist(), d, strict=True):
        n = [ids[v] for v in kept[on_road][near.query_ball_point(np.array(p[2:4]) * k, RADIUS_M)].tolist()]
        places.append([p[0], p[2], p[3], n or ([ids[c]] if dist <= FAR_M and c in ids else [])])
    slim(len(ids), edges, places, out_node)
    data = {"osm_date": OSM_DATE, "nodes": len(ids), "out": out_node, "names": names, "edges": edges, "places": places}
    roads.FILE.write_bytes(gzip.compress(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0))
    print("kavşak", len(ids), "kenar", len(edges), "| yerleşim", len(places), "yolu olmayan", sum(not p[3] for p in places), "|", roads.FILE.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
