"""Invite-only shared-ward caregiver accounts and expiring server-side sessions.
Single-deployment demo, not a multi-tenant clinical identity provider.
"""
import asyncio
import hashlib
import hmac
import logging
import re
import secrets
import sqlite3
import time
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from starlette.websockets import WebSocket

COOKIE = "painsense_session"
# A session ends after 8 hours without use. Every use extends it, so a phone that is watching a
# patient and a dashboard on the wall stay signed in.
IDLE_S = 8 * 60 * 60
RENEW_S = 10 * 60  # write the new end time at most this often
# The browser keeps the cookie for long; the server alone decides when a session ends.
COOKIE_AGE_S = 365 * 24 * 60 * 60
ROUNDS = 600_000
log = logging.getLogger("painsense.auth")
router = APIRouter(prefix="/api/auth", tags=["Authentication"])


class Login(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=128)


class Register(Login):
    name: str = Field(min_length=2, max_length=80)
    invite_code: str = Field(min_length=1, max_length=256)


def email_key(email: str) -> str:
    value = email.strip().lower()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
        raise HTTPException(422, "Enter a valid email address")
    return value


def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def password_hash(password: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ROUNDS)


class Accounts:
    def __init__(self, path: Path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS users(email TEXT PRIMARY KEY, name TEXT NOT NULL, salt BLOB NOT NULL, password BLOB NOT NULL);
                CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, email TEXT NOT NULL, expires REAL NOT NULL);
            """)

    def db(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        return db

    def create(self, email: str, name: str, password: str):
        salt = secrets.token_bytes(16)
        hashed = password_hash(password, salt)
        try:
            with self.db() as db:
                db.execute("INSERT INTO users VALUES (?, ?, ?, ?)", (email, name, salt, hashed))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Account already exists") from None
        return {"email": email, "name": name}

    def verify(self, email: str, password: str):
        with self.db() as db:
            row = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        calculated = password_hash(password, row["salt"] if row else b"\0" * 16)
        if row is None or not hmac.compare_digest(calculated, row["password"]):
            return None
        return {"email": row["email"], "name": row["name"]}

    def issue(self, email: str):
        token = secrets.token_urlsafe(32)
        with self.db() as db:
            db.execute("DELETE FROM sessions WHERE expires <= ?", (time.time(),))
            db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (digest(token), email, time.time() + IDLE_S))
        return token

    def lookup(self, token: str | None):
        if not token or len(token) > 128:
            return None
        now = time.time()
        with self.db() as db:
            row = db.execute("SELECT u.email,u.name,s.expires FROM sessions s JOIN users u ON u.email=s.email WHERE s.token=? AND s.expires>?", (digest(token), now)).fetchone()
            if row is None:
                return None
            if row["expires"] < now + IDLE_S - RENEW_S:
                db.execute("UPDATE sessions SET expires=? WHERE token=?", (now + IDLE_S, digest(token)))
        return {"email": row["email"], "name": row["name"]}

    def revoke(self, token: str | None):
        if token:
            with self.db() as db:
                db.execute("DELETE FROM sessions WHERE token=?", (digest(token),))


def ward_invite_code(settings) -> str:
    """REGISTRATION_CODE, or a code made once and kept in the private data folder."""
    if settings.registration_code:
        return settings.registration_code
    path = settings.data_dir / "invite_code.txt"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(secrets.token_urlsafe(12) + "\n", encoding="utf-8")
    log.info("The invite code for new nurse accounts is in %s", path)
    return path.read_text(encoding="utf-8").strip()


def origin_ok(connection) -> bool:
    origin = connection.headers.get("origin")
    if origin is None:
        return True  # non-browser clients still need the session cookie
    if urlsplit(origin).netloc == connection.headers.get("host"):
        return True  # our own page: a phone on the Wi-Fi address, or the hosted app
    return origin in connection.app.state.settings.cors_origin_list


async def principal(connection):
    return await asyncio.to_thread(connection.app.state.accounts.lookup, connection.cookies.get(COOKIE))


async def ws_authorized(ws: WebSocket):
    if not ws.app.state.settings.auth_required:
        return True
    return origin_ok(ws) and bool(await principal(ws))


def throttle(request: Request):
    # Bounded in-process limit on costly auth attempts; private demo only.
    key = request.client.host if request.client else "unknown"
    attempts = request.app.state.auth_attempts
    now = time.monotonic()
    if len(attempts) > 2048:
        attempts.clear()
    previous = [t for t in attempts.get(key, []) if now - t < 60]
    if len(previous) >= 12:
        raise HTTPException(429, "Too many attempts; try again in a minute")
    attempts[key] = previous + [now]


def _secure(request: Request) -> bool:
    """Keep the cookie to https, except on a page that is itself on plain http (localhost)."""
    return request.app.state.settings.session_secure and not request.headers.get("origin", "").startswith("http://")


async def sign_in(request: Request, response: Response, user: dict):
    accounts = request.app.state.accounts
    await asyncio.to_thread(accounts.revoke, request.cookies.get(COOKIE))
    token = await asyncio.to_thread(accounts.issue, user["email"])
    response.set_cookie(COOKIE, token, max_age=COOKIE_AGE_S, httponly=True, secure=_secure(request), samesite="strict", path="/")
    return user


@router.post("/register", status_code=201)
async def register(body: Register, request: Request, response: Response):
    throttle(request)
    code = request.app.state.invite_code
    if len(code) < 16:
        raise HTTPException(503, "REGISTRATION_CODE in the backend settings is too short (at least 16 characters)")
    if not hmac.compare_digest(body.invite_code.encode(), code.encode()):
        raise HTTPException(403, "Invalid ward invitation code")
    name = body.name.strip()
    if len(name) < 2:
        raise HTTPException(422, "Enter your name")
    user = await asyncio.to_thread(request.app.state.accounts.create, email_key(body.email), name, body.password)
    return await sign_in(request, response, user)


@router.post("/login")
async def login(body: Login, request: Request, response: Response):
    throttle(request)
    user = await asyncio.to_thread(request.app.state.accounts.verify, email_key(body.email), body.password)
    if not user:
        raise HTTPException(401, "Incorrect email or password")
    return await sign_in(request, response, user)


@router.get("/me")
async def me(request: Request):
    if not request.app.state.settings.auth_required:
        return {"email": "", "name": ""}  # sign-in is switched off: everyone may use the ward
    user = await principal(request)
    if not user:
        raise HTTPException(401, "Sign in required")
    return user


@router.post("/logout")
async def logout(request: Request, response: Response):
    await asyncio.to_thread(request.app.state.accounts.revoke, request.cookies.get(COOKIE))
    response.delete_cookie(COOKIE, path="/", secure=_secure(request), httponly=True, samesite="strict")
    return {"ok": True}
