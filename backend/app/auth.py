"""Invite-only shared-ward caregiver accounts and expiring server-side sessions.
Single-deployment demo, not a multi-tenant clinical identity provider.
"""
import asyncio
import hashlib
import hmac
import re
import secrets
import sqlite3
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from starlette.websockets import WebSocket

COOKIE = "painsense_session"
TTL = 8 * 60 * 60
ROUNDS = 600_000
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
            columns = {row["name"] for row in db.execute("PRAGMA table_info(users)")}
            if "patient_id" not in columns:
                db.execute("ALTER TABLE users ADD COLUMN patient_id TEXT")
            db.execute("CREATE UNIQUE INDEX IF NOT EXISTS users_patient_unique ON users(patient_id) WHERE patient_id IS NOT NULL")

    def db(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        return db

    def create(self, email: str, name: str, password: str, patient_id: str | None = None):
        salt = secrets.token_bytes(16)
        hashed = password_hash(password, salt)
        try:
            with self.db() as db:
                db.execute("INSERT INTO users(email,name,salt,password,patient_id) VALUES (?, ?, ?, ?, ?)", (email, name, salt, hashed, patient_id))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Account already exists") from None
        return {"email": email, "name": name, "role": "patient" if patient_id else "caregiver", "patient_id": patient_id}

    def verify(self, email: str, password: str):
        with self.db() as db:
            row = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        calculated = password_hash(password, row["salt"] if row else b"\0" * 16)
        if row is None or not hmac.compare_digest(calculated, row["password"]):
            return None
        return {"email": row["email"], "name": row["name"], "role": "patient" if row["patient_id"] else "caregiver", "patient_id": row["patient_id"]}

    def issue(self, email: str):
        token = secrets.token_urlsafe(32)
        with self.db() as db:
            db.execute("DELETE FROM sessions WHERE expires <= ?", (time.time(),))
            db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (digest(token), email, time.time() + TTL))
        return token

    def lookup(self, token: str | None):
        if not token or len(token) > 128:
            return None
        with self.db() as db:
            row = db.execute("SELECT u.email,u.name,u.patient_id FROM sessions s JOIN users u ON u.email=s.email WHERE s.token=? AND s.expires>?", (digest(token), time.time())).fetchone()
        return {**dict(row), "role": "patient" if row["patient_id"] else "caregiver"} if row else None

    def revoke(self, token: str | None):
        if token:
            with self.db() as db:
                db.execute("DELETE FROM sessions WHERE token=?", (digest(token),))


def origin_ok(connection) -> bool:
    origin = connection.headers.get("origin")
    if origin is None:
        return True  # non-browser clients still need the session cookie
    return origin in connection.app.state.settings.cors_origin_list


async def principal(connection):
    return await asyncio.to_thread(connection.app.state.accounts.lookup, connection.cookies.get(COOKIE))


async def ws_authorized(ws: WebSocket, patient_id: str | None = None):
    if not ws.app.state.settings.auth_required:
        return True
    if not origin_ok(ws):
        return False
    user = await principal(ws)
    return bool(user and (user["role"] == "caregiver" or (patient_id is not None and user["patient_id"] == patient_id)))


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


async def sign_in(request: Request, response: Response, user: dict):
    accounts = request.app.state.accounts
    await asyncio.to_thread(accounts.revoke, request.cookies.get(COOKIE))
    token = await asyncio.to_thread(accounts.issue, user["email"])
    response.set_cookie(COOKIE, token, max_age=TTL, httponly=True,
                        secure=request.app.state.settings.session_secure, samesite="strict", path="/")
    return user


@router.post("/register", status_code=201)
async def register(body: Register, request: Request, response: Response):
    throttle(request)
    code = request.app.state.settings.registration_code
    if not code or len(code) < 16:
        raise HTTPException(503, "Account registration is not configured")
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
    if not user or user["role"] != "caregiver":
        raise HTTPException(401, "Incorrect caregiver email or password")
    return await sign_in(request, response, user)


@router.post("/patient/login")
async def patient_login(body: Login, request: Request, response: Response):
    throttle(request)
    user = await asyncio.to_thread(request.app.state.accounts.verify, email_key(body.email), body.password)
    if not user or user["role"] != "patient":
        raise HTTPException(401, "Incorrect patient email or password")
    return await sign_in(request, response, user)


@router.get("/me")
async def me(request: Request):
    user = await principal(request)
    if not user:
        raise HTTPException(401, "Sign in required")
    return user


@router.post("/logout")
async def logout(request: Request, response: Response):
    await asyncio.to_thread(request.app.state.accounts.revoke, request.cookies.get(COOKIE))
    response.delete_cookie(COOKIE, path="/", secure=request.app.state.settings.session_secure, httponly=True, samesite="strict")
    return {"ok": True}
