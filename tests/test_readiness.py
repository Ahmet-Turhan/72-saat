"""Toplanma alanı tablosunun okunması ve hazırlık ekranına giden verinin tutarlılığı."""
import csv
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build_assembly_list", ROOT / "scripts/build_assembly_list.py")
listing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(listing)
READY = json.loads((ROOT / "web/src/pilot/hazirlik.json").read_text(encoding="utf-8"))
MAP = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))


def test_turkish_capitals_are_kept():
    assert listing.title("KELOĞLU PARKI") == "Keloğlu Parkı" and listing.title("İNLİCE") == "İnlice"
    assert listing.title("YEŞİL ALAN/PARK ALANI") == "Yeşil Alan / Park Alanı" and listing.title("ILICA") == "Ilıca"


def test_only_rows_with_a_position_are_read():
    row = lambda *c: "<tr>" + "".join(f"<td><p>{x}</p></td>" for x in c) + "</tr>"
    page = row("S.NO", "TABELA NO", "ADI", "MAHALLE", "KOORDİNAT") + row(1, 13, "PARK&nbsp;ALANI", "YEŞİL ÜZÜMLÜ", "36.6447 - 29.1295")
    assert listing.rows(page) == [{"sign": "13", "name": "Park Alanı", "hood": "Yeşilüzümlü", "lon": "29.1295", "lat": "36.6447"}]


def test_screen_data_matches_the_official_list_and_the_map():
    rows = list(csv.DictReader((ROOT / "data/reference/fethiye_assembly_areas.csv").open(encoding="utf-8")))
    assert [(a[0], a[1], a[2], a[3]) for a in READY["areas"]] == [(r["name"], r["hood"], float(r["lon"]), float(r["lat"])) for r in rows]
    places = {f"{p[2]},{p[3]}": p for p in MAP["places"]}
    assert set(READY["far"]) <= set(places) and set(READY["soft"]) <= set(places)
    assert all(places[k][4] == READY["district"] for k in READY["far"])
    pop = sum(p[5] for p in MAP["places"] if p[4] == READY["district"] and p[5])
    assert READY["people"] == pytest.approx(pop, rel=0.01) and sum(READY["far"].values()) == pytest.approx(READY["far_people"], rel=0.01)
    assert len(READY["boreholes"]) == 40
