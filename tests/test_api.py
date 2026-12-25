import json

import pytest
from fastapi.testclient import TestClient

from saat72.api import app as api


@pytest.fixture
def client(tmp_path, monkeypatch):
    (tmp_path / "A").mkdir()
    (tmp_path / "areas.json").write_text(json.dumps([{"name": "A"}]), encoding="utf-8")
    (tmp_path / "A" / "cells.json").write_text('{"cells": []}', encoding="utf-8")
    monkeypatch.setattr(api, "DATA", tmp_path)
    api._areas.cache_clear()
    yield TestClient(api.app)
    api._areas.cache_clear()


def test_areas_and_layer(client):
    assert client.get("/api/areas").json() == [{"name": "A"}]
    assert client.get("/api/areas/A/cells").json() == {"cells": []}


def test_unknown_and_traversal_rejected(client):
    assert client.get("/api/areas/B/cells").status_code == 404
    assert client.get("/api/areas/A/secrets").status_code == 404
    assert client.get("/api/areas/A/timeline").status_code == 404   # dışa aktarılmamış
    assert client.get("/api/areas/..%2F..%2Fx/cells").status_code == 404


def test_spa_fallback_keeps_api_404(client, tmp_path, monkeypatch):
    # derlenmiş arayüz varken de bilinmeyen API adresi 404 kalmalı, dosya dışına çıkılamamalı
    import importlib
    web = tmp_path / "dist"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html>", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("x", encoding="utf-8")
    monkeypatch.setenv("SAAT72_WEB_DIST", str(web))
    monkeypatch.setenv("SAAT72_PANEL_DATA", str(tmp_path))
    mod = importlib.reload(api)
    c = TestClient(mod.app)
    assert c.get("/api/areas/..%2F..%2Fx/cells").status_code == 404
    assert c.get("/api/nope").status_code == 404
    assert c.get("/some/route").text == "<!doctype html>"
    assert c.get("/").headers["cache-control"] == "no-cache"   # tarayıcı eski sürümü göstermesin
    assert c.get("/..%2Fsecret.txt").text == "<!doctype html>"
    monkeypatch.delenv("SAAT72_WEB_DIST")
    monkeypatch.delenv("SAAT72_PANEL_DATA")
    importlib.reload(api)
