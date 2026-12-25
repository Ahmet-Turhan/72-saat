import importlib

from fastapi.testclient import TestClient

from saat72.api import app as api
from saat72.api import basemap


def test_health_reports_missing_map(tmp_path, monkeypatch):
    monkeypatch.setattr(basemap, "FILE", tmp_path / "altlik.db")
    client = TestClient(api.app)
    assert client.get("/api/health").json() == {"ok": False}
    (tmp_path / "altlik.db").touch()
    assert client.get("/api/health").json() == {"ok": True}


def test_spa_fallback_keeps_api_404(tmp_path, monkeypatch):
    # derlenmiş arayüz varken de bilinmeyen API adresi 404 kalmalı, dosya dışına çıkılamamalı
    web = tmp_path / "dist"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html>", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("x", encoding="utf-8")
    monkeypatch.setenv("SAAT72_WEB_DIST", str(web))
    c = TestClient(importlib.reload(api).app)
    assert c.get("/api/areas").status_code == 404
    assert c.get("/api/nope").status_code == 404
    assert c.get("/some/route").text == "<!doctype html>"
    assert c.get("/dogrulama").text == "<!doctype html>"       # eski bağlantı ana ekrana düşer
    assert c.get("/").headers["cache-control"] == "no-cache"   # tarayıcı eski sürümü göstermesin
    assert c.get("/..%2Fsecret.txt").text == "<!doctype html>"
    monkeypatch.delenv("SAAT72_WEB_DIST")
    importlib.reload(api)
