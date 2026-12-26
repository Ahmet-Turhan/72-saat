"""Saha ekranını yerel ağdaki telefonlara açar. Kapalı başlar; masadaki görevli açınca altı haneli yeni bir PIN üretilir.

Masanın adresi (127.0.0.1) ağa hiç açılmaz. Telefonlar için ayrı ve dar bir uygulama, ayrı kapıda çalışır:
olayları okur; birimin yanıtını ve işin adımını, saha bildirimini, mahalle durumunu, destek isteğini yazar; başka hiçbir şey yapamaz.
Bağlantı şifreli değildir (HTTP): yalnız güvenilen Wi-Fi'de kullanılmalıdır.
"""

from __future__ import annotations

import hmac
import os
import secrets
import socket
import subprocess
import sys
import time
from dataclasses import dataclass, field
from ipaddress import ip_address
from pathlib import Path
from threading import Lock, Thread
from typing import Annotated
from urllib.parse import urlsplit

import uvicorn
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from pydantic import StringConstraints

from saat72.api import basemap, depts, incidents

PORT = 8020
LIFE = 4 * 3600                                    # açık unutulursa bu kadar saniye sonra kapanır
TRIES, WINDOW = 5, 60                              # bir telefon dakikada en çok bu kadar yanlış PIN deneyebilir
GIVE_UP = 30                                       # toplam yanlış deneme buna varınca giriş kapanır
MAX_PHONES = 50
COOKIE = "saha"
ANSWER = ("state", "count", "people", "gear", "leave", "result", "reply")   # işte birimin yazdığı alanlar
WEB = Path("web/dist")                             # app.py doldurur
router = APIRouter(prefix="/api/phones", tags=["phones"])


@dataclass
class Session:
    pin: str
    host: str
    port: int
    until: float
    tokens: set[str] = field(default_factory=set)
    wrong: dict[str, list[float]] = field(default_factory=dict)
    failed: int = 0
    server: uvicorn.Server | None = None


_lock, _session, _why = Lock(), None, None


def _lan() -> str | None:
    """Bu bilgisayarın yerel ağdaki adresi. Paket gönderilmez: yalnız hangi bağlantının kullanılacağı sorulur."""
    if host := os.environ.get("SAAT72_PHONE_HOST"):
        return host
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))
        except OSError:
            return None
        ip = s.getsockname()[0]
    return ip if ip_address(ip).is_private and not ip_address(ip).is_loopback else None


def _private(ip: str) -> bool:
    """Windows bu ağı "özel" sayıyor mu? Okul, kafe gibi genel ağlarda ve anlaşılamadığında açılmaz."""
    if ip_address(ip).is_loopback or sys.platform != "win32":
        return True
    ask = f"(Get-NetConnectionProfile -InterfaceIndex (Get-NetIPAddress -IPAddress '{ip_address(ip)}').InterfaceIndex).NetworkCategory"
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ask], check=False, capture_output=True, text=True, timeout=20, creationflags=subprocess.CREATE_NO_WINDOW)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return r.stdout.strip() in ("Private", "DomainAuthenticated")


def _close(why: str | None = None) -> None:
    global _session, _why
    if _session and _session.server:
        _session.server.should_exit = True
    _session, _why = None, why


def _current() -> Session | None:
    if _session and time.monotonic() > _session.until:
        _close("time")
    return _session


def _state() -> dict:
    s = _current()
    return {"open": s is not None, "url": s and f"http://{s.host}:{s.port}", "pin": s and s.pin, "phones": len(s.tokens) if s else 0, "why": _why}


def _desk(request: Request) -> None:
    """PIN'i yalnız masanın kendi bilgisayarı görebilir ve değiştirebilir."""
    if request.client is None or request.client.host not in ("127.0.0.1", "::1", "testclient"):
        raise HTTPException(403, "only on the desk computer")
    # masanın tarayıcısında açık başka bir site kapıyı açtıramasın, PIN'i okuyamasın
    origin = request.headers.get("origin")
    if any(h not in ("127.0.0.1", "localhost", "::1", "testserver") for h in (request.url.hostname, *([urlsplit(origin).hostname] if origin else []))):
        raise HTTPException(403, "only from the desk page")


@router.get("", dependencies=[Depends(_desk)])
def state() -> dict:
    with _lock:
        return _state()


@router.post("", status_code=201, dependencies=[Depends(_desk)])
def open_phones() -> dict:
    global _session, _why
    with _lock:
        if _current():
            return _state()
        host = _lan()
        if host is None:
            raise HTTPException(409, "no local network")
        if not _private(host):
            raise HTTPException(412, "public network")
        s = Session(f"{secrets.randbelow(10**6):06d}", host, PORT, time.monotonic() + LIFE)
        # imza sürücüsü ana iş parçacığında kalır; ikinci sunucu ayrı iş parçacığında çalışır
        s.server = uvicorn.Server(uvicorn.Config(build(s), host=host, port=PORT, log_level="warning", lifespan="off", server_header=False, proxy_headers=False))
        Thread(target=_serve, args=(s.server,), daemon=True).start()
        for _ in range(60):
            if s.server.started or s.server.should_exit:
                break
            time.sleep(0.05)
        if not s.server.started:
            s.server.should_exit = True
            raise HTTPException(503, "port is not available")
        _session, _why = s, None
        return _state()


def _serve(server: uvicorn.Server) -> None:
    try:
        server.run()
    except SystemExit:                             # kapı doluysa uvicorn programdan çıkmak ister; masa açık kalmalı
        server.should_exit = True


@router.delete("", dependencies=[Depends(_desk)])
def close_phones() -> dict:
    with _lock:
        _close()
        return _state()


class Login(incidents._In):
    pin: Annotated[str, StringConstraints(pattern=r"^\d{6}$")]


def build(s: Session) -> FastAPI:
    """Telefonların gördüğü uygulama. `s`: yalnız bu açılışın PIN'i ve girişleri geçerlidir."""
    app = FastAPI(openapi_url=None)
    app.add_middleware(GZipMiddleware, minimum_size=1024)

    @app.middleware("http")
    async def _same_host(request: Request, call_next):
        # başka bir site bu adresi kendi adıyla açtıramasın (DNS yeniden bağlama)
        if request.headers.get("host") != f"{s.host}:{s.port}":
            return JSONResponse({"detail": "bad host"}, 400)
        return await call_next(request)

    def inside(request: Request) -> None:
        token = request.cookies.get(COOKIE, "")
        if _current() is not s or not any(hmac.compare_digest(token.encode(), t.encode()) for t in s.tokens):
            raise HTTPException(401, "pin needed")

    @app.post("/api/login")
    def login(body: Login, request: Request, response: Response) -> dict:
        who, now = request.client.host if request.client else "?", time.monotonic()
        with _lock:
            if _current() is not s:
                raise HTTPException(401, "closed")
            recent = s.wrong[who] = [t for t in s.wrong.get(who, []) if now - t < WINDOW]
            if len(recent) >= TRIES:
                raise HTTPException(429, "too many tries")
            if not hmac.compare_digest(body.pin, s.pin):
                recent.append(now)
                s.failed += 1
                if s.failed >= GIVE_UP:
                    _close("tries")
                raise HTTPException(403, "wrong pin")
            if len(s.tokens) >= MAX_PHONES:
                raise HTTPException(429, "too many phones")
            token = secrets.token_urlsafe(32)
            s.tokens.add(token)
        response.set_cookie(COOKIE, token, max_age=LIFE, httponly=True, samesite="strict")
        return {"ok": True}

    @app.get("/api/incidents", dependencies=[Depends(inside)])
    def list_incidents() -> list[dict]:
        return [i for i in incidents.list_incidents() if not i["closed"]]

    @app.get("/api/depts", dependencies=[Depends(inside)])
    def list_depts() -> list[dict]:
        return depts.list_depts()

    @app.put("/api/depts", dependencies=[Depends(inside)])
    def set_ready(body: depts.Ready) -> list[dict]:
        return depts.set_ready(body)

    @app.post("/api/incidents/{iid}/log", status_code=201, dependencies=[Depends(inside)])
    def add(iid: int, body: incidents.NewEntry) -> dict:
        return incidents.add_entry(iid, limited(incidents.get_incident(iid), body))

    app.include_router(basemap.router)             # harita karoları açık veridir, giriş istemez

    @app.get("/")
    def home() -> RedirectResponse:
        return RedirectResponse("/saha")

    @app.get("/{path:path}")
    def page(path: str) -> FileResponse:
        if path == "saha":
            return FileResponse(WEB / "index.html", headers={"Cache-Control": "no-cache"})
        f = (WEB / path).resolve()
        if f.is_file() and WEB.resolve() in f.parents and f.name != "index.html":
            return FileResponse(f)
        raise HTTPException(404)

    return app


def limited(now: dict, body: incidents.NewEntry) -> incidents.NewEntry:
    """Telefonun yazabileceği: birime iletilen işin yanıtı ve adımı, destek isteği, saha bildirimi, mahalle durumu. Kalanı yok sayılır ya da reddedilir."""
    refuse = HTTPException(403, "not allowed from the field")
    if body.kind in ("unit", "help"):
        uid = (body.unit or body.help).id
        had = next((u for u in now["units"] if u["id"] == uid and u["owner"] in incidents.DEPTS), None)
        if had is None or (body.kind == "unit" and body.unit.state == "asked"):
            raise refuse
        role = had["owner"]
        if body.kind == "help":
            return incidents.NewEntry(kind="help", role=role, help=body.help)
        # iş, yer ve masanın notu yazıldığı gibi kalır: telefon yalnız birimin yanıtını değiştirir
        return incidents.NewEntry(kind="unit", role=role, unit={**{k: v for k, v in had.items() if k != "at"}, **{k: getattr(body.unit, k) for k in ANSWER}})
    if body.kind == "report" and body.role != "Nöbetçi görevli" and not body.report.ring and body.report.kind != "unreached" and body.report.id[:2] in ("p-", "f-"):
        # yanlış bildirimi yalnız yazan geri alır
        if not body.report.open and not any(r["id"] == body.report.id and r["role"] == body.role for r in now["reports"]):
            raise refuse
        return incidents.NewEntry(kind="report", role=body.role, report=body.report)
    if body.kind == "hood":
        return incidents.NewEntry(kind="hood", role="Muhtar", hood=body.hood)
    raise refuse
