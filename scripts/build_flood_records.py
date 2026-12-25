"""Sel ve heyelan kayıtlarını ekranın okuduğu dosyaya çevirir: data/reference/mugla_{floods,landslides}.csv → web/src/pilot/sel.json.

Kayıt = yer, tarih, tür, kaynak. Haberlerden yalnız bu bilgiler alınır, metin alınmaz. Haritada karşılığı olmayan yer yazılır ve atlanır.
Kullanım: python -I scripts/build_flood_records.py
"""

from __future__ import annotations

import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    places = json.loads((ROOT / "web/public/pilot/harita.json").read_text(encoding="utf-8"))["places"]
    out = []
    for kind, name in (("flood", "floods"), ("landslide", "landslides")):
        for r in csv.DictReader((ROOT / f"data/reference/mugla_{name}.csv").open(encoding="utf-8")):
            same = [p for p in places if p[0] == r["name"] and p[4] == r["district"]]
            if not same:
                print("haritada yok:", r["name"], r["district"])
                continue
            p = max(same, key=lambda q: q[5] or 0)
            plan = r["source"] == "DSİ"                      # olay değil, taşkın etki alanı kaydı
            out.append({"at": [p[2], p[3]], "kind": "plan" if plan else kind, "date": r["date"], "note": r.get("note"),
                        "source": {"DSİ": "DSİ Bölge Taşkın Planı 2010", "AFAD": "Muğla AFAD, Fethiye Afet Tehlike Analizi 2013"}.get(r["source"], r["source"])})
    f = ROOT / "web/src/pilot/sel.json"
    f.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(len(out), "kayıt", f.stat().st_size, "bayt")


if __name__ == "__main__":
    main()
