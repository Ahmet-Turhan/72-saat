"""Fethiye toplanma alanları: Kaymakamlığın sayfasındaki tablo (131 alan) → data/reference/fethiye_assembly_areas.csv.

Sayfa data/raw/fethiye_hazirlik/toplanma.html olarak saklanır, yoksa indirilir. Kullanım: python scripts/build_assembly_list.py
"""

from __future__ import annotations

import csv
import html
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
URL = "https://www.fethiye.gov.tr/fethiye-ilcesi-afet-ve-acil-durum-toplanma-alanlari"
RAW, OUT = ROOT / "data/raw/fethiye_hazirlik/toplanma.html", ROOT / "data/reference/fethiye_assembly_areas.csv"
SAME = {"Arpacık (Nif)": "Arpacık", "Yeşil Üzümlü": "Yeşilüzümlü"}   # haritadaki yazım


def title(s: str) -> str:
    """BÜYÜK HARF adı Türkçe kurala göre yazar: "KELOĞLU PARKI" → "Keloğlu Parkı"."""
    low = s.replace("I", "ı").replace("İ", "i").lower()
    out = re.sub(r"(^|[\s/(.])([a-zçğıöşü])", lambda m: m[1] + {"i": "İ", "ı": "I"}.get(m[2], m[2].upper()), low)
    return re.sub(r"\s*/\s*", " / ", out)


def rows(page: str) -> list[dict]:
    out = []
    for tr in re.findall(r"(?s)<tr.*?</tr>", page):
        c = [" ".join(html.unescape(re.sub(r"<[^>]+>", "", x)).split()) for x in re.findall(r"(?s)<td.*?</td>", tr)]
        m = re.fullmatch(r"(3\d\.\d+)-(2\d\.\d+)", c[-1].replace(" ", "")) if len(c) == 5 else None
        if m:
            hood = title(c[3])
            out.append({"sign": c[1], "name": title(c[2]), "hood": SAME.get(hood, hood), "lon": m[2], "lat": m[1]})
    return out


def main() -> None:
    if not RAW.exists():
        RAW.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
        RAW.write_bytes(urllib.request.urlopen(req, timeout=40).read())
    r = rows(RAW.read_text(encoding="utf-8"))
    with OUT.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, r[0], lineterminator="\n")
        w.writeheader()
        w.writerows(r)
    print(len(r), "alan,", len({x["hood"] for x in r}), "mahalle")


if __name__ == "__main__":
    main()
