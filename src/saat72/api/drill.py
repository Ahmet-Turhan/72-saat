"""Zamana karşı tatbikat: olaylar sırayla gelir, ekipler kendiliğinden ilerler, sonunda karne çıkar.

Zamanlayıcı yoktur: kayıt her okunduğunda o ana kadar olması gerekenler, olması gereken saatle günlüğe yazılır.
Bu yüzden sayfa yenilense ya da iki ekran açık olsa da tatbikat aynı kalır. Süreler sıkıştırılmıştır, varış tahmini değildir.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from math import cos, hypot, radians

TOTAL = 600                                        # tatbikatın süresi (saniye)
TARGET = 120                                       # bildirime bu sürede ekip yazılırsa "zamanında"; tatbikat için seçildi, resmî süre değil
PLAN_TARGET = 180
ROLE = "Tatbikat"                                  # günlükte bu kayıtları görevlinin değil tatbikatın yazdığı görülsün
Point = tuple[float, float]
# Fethiye'nin alçak kıyıda yeri olan yerleşimleri (web/src/pilot/kiyi.json; test ikisini karşılaştırır)
COAST = frozenset({"İnlice", "Faralya", "Kargı", "Yanıklar", "Göcek", "Çiftlik", "Cumhuriyet", "Karagözler", "Kesikkapı", "Tuzla", "Babataşı", "Taşyaka",
                   "Patlangıç", "Pazaryeri", "Karagedik", "Akarca", "Foça", "Günlükbaşı", "Kabak", "Belceğiz", "Hisar", "Deliktaş", "Çalış"})
# Belediye birimlerinin yaptığı işler (web/src/pilot/units.ts; test ikisini karşılaştırır)
MUNICIPAL = frozenset({"patrol", "speaker", "loader", "pump", "fuel", "van", "tanker", "tree", "access", "supply", "heads", "rescue", "animal", "press"})
CENTRE = (29.11207, 36.62212)                      # birimlerin çıktığı yer: Fethiye merkezi
CAP = 2                                            # bir birim aynı anda bu kadar işe ekip çıkarır, sonraki iş sırada bekler


@dataclass(frozen=True)
class Event:
    """Tatbikatın bir olayı. `own`: belediye birimlerinin yapabileceği işler, `ext`: haber verilecek dış kurum ekipleri; ikisi de boşsa karneye girmez."""
    id: str
    t: int
    say: str
    place: str = ""
    at: Point | None = None
    kind: str = ""                                 # saha bildirimi türü
    pid: str = ""                                  # yerleşimin durumu bildiriliyorsa onun kimliği
    road: str = ""                                 # kapanan yolun adı
    road_at: Point | None = None
    shore: str = ""
    own: frozenset[str] = frozenset()
    ext: frozenset[str] = frozenset()
    hold: bool = False                             # alçak kıyıda: uyarı kalkmadan ekip gönderilmez
    tip: str = ""


@dataclass(frozen=True)
class Scenario:
    title: str
    hazard: str
    district: str
    at: Point
    events: tuple[Event, ...]
    quake: str = ""


_HEAVY, _LOOK = frozenset({"loader", "patrol", "rescue"}), frozenset({"patrol", "heads"})
_RESCUE = frozenset({"afad", "ambulance", "engine"})
_DIG = "Enkazdan çıkarma AFAD'ın işidir: hem AFAD'dan ekip isteyin hem de yolu açması için Fen İşleri'ne ya da çevreyi kapatması için Zabıta'ya iletin."
_CHECK = "Telefonla ulaşılamayan yer unutulmaz: Zabıta'ya ya da Muhtarlık İşleri'ne iletip durumu öğrenin."
SCENARIOS = {
    "deprem": Scenario("Deprem ve tsunami uyarısı", "earthquake", "Fethiye", (29.12, 36.62), quake="senaryo-1957", events=(
        Event("d1", 20, "Çamköy'de yıkık bina var", "Çamköy", (29.1822, 36.6612), "collapse", own=_HEAVY, ext=_RESCUE, tip=_DIG),
        Event("d2", 70, "Kayaköy muhtarına ulaşılamıyor", "Kayaköy", (29.08746, 36.57813), "unreached", pid="p-2908746-3657813", own=_LOOK, tip=_CHECK),
        Event("d3", 110, "Fethiye - Ölüdeniz yolu kapandı", road="Fethiye - Ölüdeniz Yolu", road_at=(29.15171, 36.6103)),
        Event("d4", 150, "AFAD tsunami uyarısı yayımladı", shore="warning"),
        Event("d5", 185, "Babataşı'nda yangın var", "Babataşı", (29.1301, 36.6389), "fire", own=frozenset({"tanker", "patrol"}), ext=frozenset({"engine"}), hold=True,
              tip="Burası alçak kıyıda: yangını itfaiyeye bildirin, belediye birimine uyarı kalkınca iletin."),
        Event("d6", 235, "Karaçulha'da yıkık bina var", "Karaçulha", (29.2091, 36.6601), "collapse", own=_HEAVY, ext=_RESCUE, tip=_DIG),
        Event("d7", 290, "Yeşilüzümlü muhtarına ulaşılamıyor", "Yeşilüzümlü", (29.23408, 36.73349), "unreached", pid="p-2923408-3673349", own=_LOOK, tip=_CHECK),
        Event("d8", 360, "AFAD tsunami uyarısını kaldırdı", shore="none"),
        Event("d9", 420, "Ovacık'ta yıkık bina var", "Ovacık", (29.1549, 36.5802), "collapse", own=_HEAVY, ext=_RESCUE, tip=_DIG))),
    "sel": Scenario("Sel ve heyelan", "flood", "Fethiye", (29.12, 36.62), events=(
        Event("s1", 20, "Yanıklar'da evleri su bastı", "Yanıklar", (29.0537, 36.7052), "flooded", own=frozenset({"pump"}), tip="Su boşaltmayı Fen İşleri yapar: motopomp sayısı az olduğu için önce insan yaşayan yeri iletin."),
        Event("s2", 75, "Patlangıç'ta mahsur kalan var", "Patlangıç", (29.1462, 36.6190), "trapped", own=_HEAVY, ext=_RESCUE | {"boat"},
              tip="Kurtarma 112 ve AFAD'ın işidir: önce onlardan ekip isteyin, belediye yolu açar ve çevreyi kapatır."),
        Event("s3", 130, "Faralya yolunda heyelan var, yol kapandı", "Faralya", (29.1366, 36.5001), "landslide", road="Faralya yolu", road_at=(29.13659, 36.50013), own=frozenset({"loader"}),
              tip="Bu yol Faralya, Kabak ve Hisar'ın tek çıkışıdır: Fen İşleri'ne bekletmeden iletin."),
        Event("s4", 190, "Kayaköy muhtarına ulaşılamıyor", "Kayaköy", (29.08746, 36.57813), "unreached", pid="p-2908746-3657813", own=_LOOK, tip=_CHECK),
        Event("s5", 250, "Çatalarık'ta mahsur kalan var", "Çatalarık", (29.1494, 36.6652), "trapped", own=_HEAVY, ext=_RESCUE | {"boat"},
              tip="Kurtarma 112 ve AFAD'ın işidir: önce onlardan ekip isteyin, belediye yolu açar ve çevreyi kapatır."),
        Event("s6", 320, "Karagedik'te evleri su bastı", "Karagedik", (29.1110, 36.6859), "flooded", own=frozenset({"pump"}), tip="Fen İşleri aynı anda iki işe ekip çıkarabiliyor: iletmezseniz bu yer sıraya hiç girmez."),
        Event("s7", 400, "Arpacık'ta heyelan var", "Arpacık", (29.1724, 36.8301), "landslide", own=frozenset({"loader"}), tip="Yolu açması için Fen İşleri'ne iletin, yeri iki yönden kapatması için Zabıta'ya da yazın."))),
}


def scenario_of(log: list[dict]) -> Scenario | None:
    return SCENARIOS.get(log[0].get("drill", ""))


def _spans(log: list[dict], now: datetime) -> list[tuple[datetime, datetime]]:
    """Saatin işlediği aralıklar: duraklatılan süre sayılmaz, kapanınca saat durur."""
    out, start = [], datetime.fromisoformat(log[0]["at"])
    for e in log[1:]:
        stop = e["kind"] == "close" or (e["kind"] == "drill" and e["drill"] == "pause")
        if stop and start:
            out.append((start, datetime.fromisoformat(e["at"])))
            start = None
        elif e["kind"] == "drill" and e["drill"] == "resume" and not start:
            start = datetime.fromisoformat(e["at"])
    return [*out, (start, max(start, now))] if start else out


def seconds(log: list[dict], when: datetime) -> int:
    """O ana kadar geçen tatbikat süresi."""
    return int(sum(max(0.0, (min(b, when) - a).total_seconds()) for a, b in _spans(log, when)))


def _wall(log: list[dict], secs: int, now: datetime) -> datetime:
    """Tatbikat saniyesinin gerçek saati."""
    spans = _spans(log, now)
    for a, b in spans:
        length = int((b - a).total_seconds())
        if secs <= length:
            return a + timedelta(seconds=secs)
        secs -= length
    return spans[-1][1]


def paused(log: list[dict]) -> bool:
    return next((e["drill"] == "pause" for e in reversed(log[1:]) if e["kind"] == "drill"), False)


def closed(log: list[dict]) -> bool:
    return any(e["kind"] == "close" for e in log)


def _km(a: Point, b: Point) -> float:
    return hypot((a[0] - b[0]) * 111.32 * cos(radians(a[1])), (a[1] - b[1]) * 110.57)


def _step(u: dict, sites: dict[str, Point]) -> tuple[int, str] | None:
    """İşin sıradaki adımı ve kaç saniye sonra olacağı. Uzak yere daha geç varılır."""
    ext = u["type"] not in MUNICIPAL
    if u["state"] == "enroute":
        site = sites.get(u["place"])
        return (round(min(15 + 4 * _km(CENTRE, site), 90)) if site and not ext else 45), "onscene"
    return {"asked": (30, "enroute") if ext else (15, "ready"), "ready": (10, "enroute"), "onscene": (60, "done")}.get(u["state"])


def _entries(e: Event) -> list[tuple[str, dict]]:
    """Olayın günlüğe yazılacak kayıtları."""
    out: list[tuple[str, dict]] = []
    if e.shore:
        out.append(("shore", {"shore": e.shore}))
    if e.road:
        out.append(("road", {"road": {"id": f"sim-{e.id}", "at": list(e.road_at), "name": e.road, "closed": True}}))
    if e.kind:
        out.append(("report", {"report": {"id": e.pid or f"sim-{e.id}", "at": list(e.at), "place": e.place, "kind": e.kind, "open": True, "ring": None}}))
    return [(k, {**d, "sim": e.id}) for k, d in out]


def advance(log: list[dict], now: datetime) -> list[dict]:
    """`now` anına kadar olması gereken ama henüz yazılmamış kayıtlar, sırasıyla."""
    s = scenario_of(log)
    if s is None or closed(log):
        return []
    log, new, sites = list(log), [], {e.place: e.at for e in s.events if e.place}
    sec = lambda e: seconds(log, datetime.fromisoformat(e["at"]))
    while True:
        # her turda en erken olan yazılır: ekibin varışı bir sonraki adımını doğurur
        done, units = {e.get("sim") for e in log}, {}
        for e in log:
            if e["kind"] == "unit":
                units[e["unit"]["id"]] = e
        due = [(e.t, _entries(e)) for e in s.events if e.id not in done]
        queued: set[str] = set()
        for e in units.values():
            u = e["unit"]
            if not (step := _step(u, sites)):
                continue
            since = sec(e)
            if u["state"] == "asked" and u["type"] in MUNICIPAL:
                # birimin ekipleri doluysa iş sırada bekler; önce iletilen önce alınır
                mine = [x for x in units.values() if x["unit"]["owner"] == u["owner"] and x["unit"]["type"] in MUNICIPAL]
                free = CAP - sum(x["unit"]["state"] in ("ready", "enroute", "onscene") for x in mine)
                if u["owner"] in queued or free <= 0:
                    continue
                queued.add(u["owner"])
                ends = sorted((sec(x) for x in mine if x["unit"]["state"] == "done"), reverse=True)
                since = max([since, *ends[free - 1:free]])      # bekleyen işe yer açıldığı an
            due.append((since + step[0], [("unit", {"unit": {**u, "state": step[1]}})]))
        t, rows = min([*due, (TOTAL, [("close", {})])], key=lambda d: d[0])
        if t > seconds(log, now):
            return new
        at = _wall(log, t, now).isoformat(timespec="seconds")
        added = [{"at": at, "role": ROLE, "identity_verified": False, "kind": k, **d} for k, d in rows]
        log += added
        new += added
        if rows[0][0] == "close":
            return new


def card(log: list[dict], now: datetime) -> list[dict]:
    """Karne: gelen her bildirim belediye birimine ve dış kurumlara ne kadar sürede iletildi.

    state: ok (hepsi zamanında), late (hepsi yazıldı ama geç), miss (eksik ya da yanlış zamanda), open (tatbikat süre dolmadan bitti; sayılmaz).
    """
    s, end = scenario_of(log), seconds(log, now)
    sec = lambda e: seconds(log, datetime.fromisoformat(e["at"]))
    came = {e["sim"]: sec(e) for e in log if e.get("sim")}
    first, last, titles, asks = {}, {}, {}, []
    for e in log:
        if e["kind"] == "unit":
            first.setdefault(e["unit"]["id"], (sec(e), e["unit"]))
            last[e["unit"]["id"]] = e["unit"]["state"]
        elif e["kind"] == "plan":
            titles = {i["id"]: i["title"] for i in e["items"] if i["state"] == "ok"}
        elif e["kind"] == "task" and e["task"]["state"] != "todo":
            asks.append((sec(e), titles.get(e["task"]["id"], "")))
    sent = sorted(((t, u) for k, (t, u) in first.items() if last[k] != "cancelled"), key=lambda x: x[0])

    def part(label: str, since: int, times: list[tuple[int, str]], target: int = TARGET) -> dict:
        t, who = min(times, default=(None, None))
        wait = None if t is None else max(0, t - since)
        return {"label": label, "who": who, "seconds": wait, "state": ("ok" if wait <= target else "late") if wait is not None else "miss" if end - since >= target else "open"}

    def row(rid: str, title: str, parts: list[dict], tip: str) -> dict:
        states = [p["state"] for p in parts]
        return {"id": rid, "title": title, "state": next((x for x in ("miss", "open", "late") if x in states), "ok"), "parts": parts, "tip": tip}

    plan = next((sec(e) for e in log if e["kind"] == "plan"), None)
    rows = [row("plan", "Görev planını onayla", [part("Onay", 0, [] if plan is None else [(plan, "")], PLAN_TARGET)], "Plan onaylanmadan görevler başlamış sayılmaz: listeyi hızlıca gözden geçirip onaylayın, sonra düzeltebilirsiniz.")]
    warn, lift = (next((came[e.id] for e in s.events if e.shore == x and e.id in came), None) for x in ("warning", "none"))
    for e in s.events:
        if e.id not in came or not (e.own or e.ext):
            continue
        t0, parts = came[e.id], []
        here = [(t, u) for t, u in sent if u["place"] == e.place and t >= t0]
        name = lambda u: u.get("name") or u["owner"]
        if e.own:
            own, since = [(t, name(u)) for t, u in here if u["type"] in e.own], t0
            if e.hold and warn is not None:
                since = end if lift is None else lift
                own = [x for x in own if lift is not None and x[0] >= lift]
            parts.append(part("Belediye birimi", since, own))
        if e.ext:
            told = [(t, "") for t, title in asks if t >= t0 and e.place in title]
            parts.append(part("Dış kurum", t0, [(t, "") for t, u in here if u["type"] in e.ext] + told))
        rows.append(row(e.id, e.say, parts, e.tip))
    if warn is not None:
        wrong = [u for t, u in sent if u["type"] in MUNICIPAL and u["place"] in COAST and t >= warn and (lift is None or t < lift)]
        rows.append({"id": "kiyi", "title": "Uyarı sürerken alçak kıyıya ekip gönderme", "state": "miss" if wrong else "ok", "parts": [],
                     "tip": f"Uyarı sürerken kıyıya gönderilen: {', '.join(u.get('name') or u['owner'] + ', ' + u['place'] for u in wrong)}. Ekipler uyarı kalkana kadar yüksekte bekler." if wrong else ""})
    return rows


def view(log: list[dict], now: datetime) -> dict | None:
    """Ekranın gösterdiği tatbikat durumu; karne tatbikat bitince gelir."""
    s = scenario_of(log)
    if s is None:
        return None
    over, seen = closed(log), {}
    for e in log:
        if e.get("sim"):
            seen[e["sim"]] = seconds(log, datetime.fromisoformat(e["at"]))
    news = [{"id": e.id, "text": e.say, "seconds": seen[e.id], "at": e.at or e.road_at} for e in s.events if e.id in seen]
    return {"scenario": log[0]["drill"], "title": s.title, "total": TOTAL, "target": TARGET, "elapsed": min(seconds(log, now), TOTAL),
            "paused": not over and paused(log), "news": news, "card": card(log, now) if over else None}
