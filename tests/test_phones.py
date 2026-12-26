"""Telefon girişi: kapalı başlar, PIN ister, yanlış denemeyi sınırlar; telefon yalnız kendi işini yazabilir."""

import socket

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import incidents, phones

FLOOD = {"hazard": "flood", "mode": "drill", "lon": 29.12, "lat": 36.62, "started_at": "2026-12-24T17:30:00Z", "district": "Fethiye"}


@pytest.fixture
def desk(tmp_path, monkeypatch):
    monkeypatch.setattr(incidents, "DB", tmp_path / "t.db")
    return TestClient(api.app)


@pytest.fixture
def session(monkeypatch):
    s = phones.Session("123456", "192.168.1.5", 8020, phones.time.monotonic() + 100)
    monkeypatch.setattr(phones, "_session", s)
    return s


def phone(s, addr="192.168.1.20"):
    return TestClient(phones.build(s), base_url=f"http://{s.host}:{s.port}", client=(addr, 5000))


def test_pin_is_needed_and_tries_are_limited(desk, session):
    p = phone(session)
    assert p.get("/api/incidents").status_code == 401 and p.get("/api/depts").status_code == 401 and p.put("/api/depts", json={"name": "Zabıta"}).status_code == 401
    assert p.post("/api/incidents/1/log", json={"kind": "close"}).status_code == 401
    assert [p.post("/api/login", json={"pin": "000000"}).status_code for _ in range(6)] == [403] * 5 + [429]
    assert p.post("/api/login", json={"pin": "123456"}).status_code == 429          # beklemeden doğru PIN de geçmez
    q = phone(session, "192.168.1.21")
    r = q.post("/api/login", json={"pin": "123456"})
    assert r.status_code == 200 and "httponly" in r.headers["set-cookie"].lower() and "samesite=strict" in r.headers["set-cookie"].lower()
    assert q.get("/api/incidents").json() == [] and len(q.get("/api/depts").json()) > 0
    assert p.get("/api/incidents").status_code == 401


def test_many_wrong_pins_close_the_door(desk, session):
    codes = [phone(session, f"192.168.1.{k // 5 + 30}").post("/api/login", json={"pin": "999999"}).status_code for k in range(phones.GIVE_UP)]
    assert set(codes) == {403} and desk.get("/api/phones").json() == {"open": False, "url": None, "pin": None, "phones": 0, "why": "tries"}
    assert phone(session).post("/api/login", json={"pin": "123456"}).status_code == 401


def test_other_hosts_and_expired_sessions_are_refused(desk, session):
    p = phone(session)
    p.post("/api/login", json={"pin": "123456"})
    assert p.get("/api/depts", headers={"host": "kotu.example"}).status_code == 400
    session.until = 0
    assert p.get("/api/depts").status_code == 401 and desk.get("/api/phones").json()["why"] == "time"


def test_phone_can_only_do_field_work(desk, session):
    iid = desk.post("/api/incidents", json=FLOOD).json()["id"]
    url = f"/api/incidents/{iid}/log"
    unit = {"id": "e-1", "type": "patrol", "owner": "Zabıta", "count": 1, "place": "Kayaköy", "state": "asked", "note": "Yolu kapatın"}
    ext = {**unit, "id": "e-9", "type": "afad", "owner": "AFAD"}
    for u in (unit, ext):
        desk.post(url, json={"kind": "unit", "unit": u})
    desk.post(url, json={"kind": "report", "report": {"id": "b1", "at": [29.1, 36.6], "place": "Ovacık", "kind": "trapped"}})
    p = phone(session)
    p.post("/api/login", json={"pin": "123456"})
    r = p.post(url, json={"kind": "unit", "role": "Nöbetçi görevli", "unit": {**unit, "place": "Başka yer", "note": "değişti", "state": "enroute", "count": 2, "people": 5, "result": "part", "reply": "İki ekip"}})
    assert (r.json()["units"][0]["people"], r.json()["units"][0]["result"]) == (5, "part")
    assert (r.json()["units"][0]["note"], r.json()["units"][0]["count"], r.json()["units"][0]["reply"]) == ("Yolu kapatın", 2, "İki ekip")
    assert (r.status_code, r.json()["units"][0]["place"], r.json()["units"][0]["state"], r.json()["log"][-1]["role"]) == (201, "Kayaköy", "enroute", "Zabıta")
    report = {"id": "p-2908746-3657813", "at": [29.08746, 36.57813], "place": "Kayaköy", "kind": "ok"}
    assert p.post(url, json={"kind": "report", "role": "Muhtar", "report": report}).status_code == 201
    assert p.post(url, json={"kind": "report", "role": "Zabıta", "report": {**report, "open": False}}).status_code == 403     # başkasının bildirimini silemez
    assert p.post(url, json={"kind": "report", "role": "Muhtar", "report": {**report, "open": False}}).status_code == 201
    hood = {"id": "h-2908746-3657813", "at": [29.08746, 36.57813], "place": "Kayaköy", "road": "bad"}
    assert p.post(url, json={"kind": "hood", "hood": hood}).json()["log"][-1]["role"] == "Muhtar"
    assert p.put("/api/depts", json={"name": "Zabıta", "ready": 2}).json()[0]["ready"] == 2
    assert p.post(url, json={"kind": "help", "help": {"id": "e-1", "need": "medical"}}).status_code == 201
    for bad in ({"kind": "close"}, {"kind": "unit", "unit": {**unit, "id": "e-2", "state": "enroute"}}, {"kind": "unit", "unit": {**unit, "state": "asked"}}, {"kind": "unit", "unit": {**ext, "state": "enroute"}}, {"kind": "seen", "seen": {"id": "b1"}},
                {"kind": "report", "report": report}, {"kind": "report", "role": "Muhtar", "report": {**report, "id": "b1", "open": False}},
                {"kind": "plan", "items": [{"id": "a", "title": "a", "who": "Zabıta", "state": "ok"}]}):
        assert p.post(url, json=bad).status_code == 403, bad
    for path in ("/api/phones", "/api/places", "/api/quakes", "/docs", "/openapi.json", "/masa", "/index.html", "/../pyproject.toml"):
        assert p.get(path).status_code in (404, 405), path
    assert p.post("/api/incidents", json=FLOOD).status_code == 405


def test_desk_opens_and_closes_a_real_port(desk, monkeypatch):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        free = s.getsockname()[1]
    monkeypatch.setattr(phones, "PORT", free)
    monkeypatch.setenv("SAAT72_PHONE_HOST", "127.0.0.1")
    assert desk.get("/api/phones").json()["open"] is False
    a = desk.post("/api/phones").json()
    try:
        assert a["open"] and len(a["pin"]) == 6 and a["url"] == f"http://127.0.0.1:{free}"
        assert desk.post("/api/phones").json()["pin"] == a["pin"]                    # ikinci kez basmak PIN'i değiştirmez
        with socket.create_connection(("127.0.0.1", free), 2) as c:
            c.sendall(f"GET /api/depts HTTP/1.1\r\nHost: 127.0.0.1:{free}\r\nConnection: close\r\n\r\n".encode())
            assert b" 401 " in c.recv(200)
    finally:
        assert desk.delete("/api/phones").json()["open"] is False
    assert TestClient(api.app, client=("192.168.1.9", 1)).get("/api/phones").status_code == 403


def test_only_private_addresses_are_used(monkeypatch):
    monkeypatch.delenv("SAAT72_PHONE_HOST", raising=False)
    ip = phones._lan()
    assert ip is None or phones.ip_address(ip).is_private


def test_public_network_and_other_sites_cannot_open(desk, monkeypatch):
    monkeypatch.setenv("SAAT72_PHONE_HOST", "192.168.1.5")
    monkeypatch.setattr(phones, "_private", lambda ip: False)
    assert desk.post("/api/phones").status_code == 412 and desk.get("/api/phones").json()["open"] is False
    for bad in ({"origin": "https://kotu.example"}, {"host": "kotu.example"}, {"origin": "null"}):
        assert desk.post("/api/phones", headers=bad).status_code == 403 and desk.get("/api/phones", headers=bad).status_code == 403


def test_unknown_network_counts_as_public(monkeypatch):
    monkeypatch.setattr(phones.sys, "platform", "win32")
    monkeypatch.setattr(phones.subprocess, "CREATE_NO_WINDOW", 0, raising=False)

    def fail(*_, **__):
        raise OSError
    monkeypatch.setattr(phones.subprocess, "run", fail)
    assert phones._private("192.168.1.5") is False and phones._private("127.0.0.1") is True
