"""Yer arama ve kayıtlı yerler."""

import sqlite3

import pytest
from fastapi.testclient import TestClient

from saat72.api import basemap, incidents, search
from saat72.api.app import app

ROWS = [("Fethiye", "İlçe merkezi", "Fethiye", 29.12, 36.62, -2), ("Taşyaka", "Mahalle", "Fethiye", 29.11, 36.65, -1), ("Çalış Plajı", "Plaj", "Fethiye", 29.10, 36.66, 1),
        ("Atatürk Caddesi", "Cadde", "Milas", 27.78, 37.31, 1), ("Atatürk Caddesi", "Cadde", "Cumhuriyet, Fethiye", 29.11, 36.62, 1),
        ("625. Sokak", "Sokak", "Taşyaka, Fethiye", 29.115, 36.65, 1), ("625. Sokak No 12", "Adres", "Taşyaka, Fethiye", 29.116, 36.65, 2),
        ("Uzak Otel", "Otel", "İnönü Blv. No:12 · Tuzla, Fethiye", 29.13, 36.64, 2), ("Yakın Otel", "Otel", "İnönü Blv. No:128 · Tuzla, Fethiye", 29.12, 36.63, 2)]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(basemap, "FILE", tmp_path / "altlik.db")
    monkeypatch.setattr(incidents, "DB", tmp_path / "olay.db")
    with sqlite3.connect(basemap.FILE) as db:
        db.executescript(search.SCHEMA)
        for i, (n, k, a, x, y, r) in enumerate(ROWS, 1):
            norm = " ".join(search.tokens(n))
            db.execute("INSERT INTO place VALUES (?,?,?,?,?,?,?,?)", (i, n, norm, k, a, x, y, r))
            db.execute("INSERT INTO place_fts(rowid, text) VALUES (?,?)", (i, " ".join([norm, *search.tokens(k), *search.tokens(a)])))
    db.close()
    return TestClient(app)


def names(client, q, **at):
    r = client.get("/api/search", params={"q": q, **at}).json()
    return r["note"], [h["name"] for h in r["results"]]


def test_letters_and_abbreviations_do_not_matter(client):
    assert names(client, "calis")[1] == ["Çalış Plajı"] == names(client, "ÇALIŞ PLAJI")[1]
    assert names(client, "tasyaka 625 sk")[1][0] == "625. Sokak"
    assert names(client, "ataturk cad fethiye")[1] == ["Atatürk Caddesi"]
    assert names(client, "fethiye")[1][0] == "Fethiye"


def test_nearer_result_comes_first(client):
    r = client.get("/api/search", params={"q": "atatürk", "lon": 27.8, "lat": 37.3}).json()["results"]
    assert [h["area"] for h in r] == ["Milas", "Cumhuriyet, Fethiye"]


def test_missing_house_number_and_typo_are_reported(client):
    assert names(client, "625. sokak no 12") == (None, ["625. Sokak No 12"])
    assert names(client, "inönü bulvarı 12", lon=29.12, lat=36.63)[1] == ["Uzak Otel", "Yakın Otel"]      # 12, 128'den önce
    assert names(client, "625 sokak 99")[0] == "number"
    assert names(client, "tasyuka")[0] == "similar" and "Taşyaka" in names(client, "tasyuka")[1]
    assert names(client, "zzzzqq") == (None, [])
    assert names(client, "\"*()") == (None, [])                                      # arama dili karakterleri zararsız


def test_coordinates_in_either_order(client):
    for q in ("36.5735, 29.0765", "29.0765 36.5735"):
        r = client.get("/api/search", params={"q": q}).json()["results"][0]
        assert (r["lon"], r["lat"]) == (29.0765, 36.5735)


def test_saved_places_stay_and_removed_ones_are_only_marked(client):
    p = {"name": " Fethiye ", "lon": 29.12, "lat": 36.62, "zoom": 13.2}
    r = client.post("/api/places", json=p)
    assert r.status_code == 201 and r.json()[0]["name"] == "Fethiye" and client.get("/api/places").json() == r.json()
    assert client.post("/api/places", json=p).status_code == 409                       # aynı ad
    assert client.post("/api/places", json={**p, "name": "Ankara", "lon": 32.8, "lat": 39.9}).status_code == 422
    assert client.post("/api/places", json={**p, "name": "  "}).status_code == 422
    pid = r.json()[0]["id"]
    assert client.delete(f"/api/places/{pid}").json() == [] and client.delete(f"/api/places/{pid}").status_code == 404
    with sqlite3.connect(incidents.DB) as db:
        assert db.execute("SELECT count(*) FROM saved_place WHERE removed_at IS NOT NULL").fetchone() == (1,)
    db.close()


def test_contact_details_are_removed_but_addresses_stay():
    f = search.without_contact
    assert f("Alanya Apart - Ören 05394843750") == "Alanya Apart - Ören"
    assert f("Kazıklı balık avı 543 397 77 03") == "Kazıklı balık avı"
    assert f("Çiçekçi 0252-212 23 00") == "Çiçekçi" and f("Otel www.otel.com") == "Otel" and f("Otel email: a.b@otel.com") == "Otel"
    assert f("05449421998.  &. 02526124503") == ""
    for keep in ("Süleyman Demirel Blv. No: 180/1", "1398. Sokak No:12", "Nokt@net Cafe", "İnönü Bulvarı 74/b", "Fethiye 48300"):
        assert f(keep) == keep
