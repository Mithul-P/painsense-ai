"""Private ward authentication and persistent live records."""
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from app import auth
from app.main import create_app
from app.routes import ws
from conftest import make_settings

ACCOUNT = {"email":"caregiver@example.test", "password":"a-long-demo-password", "name":"Caregiver Test", "invite_code":"test-invite-code-only"}


def test_live_auth_and_persistence(tmp_path):
    settings = make_settings(tmp_path, auth_required=True, demo_seed_patients=False, use_memory_storage=False, session_secure=False, registration_code=ACCOUNT["invite_code"])
    with TestClient(create_app(settings)) as c:
        assert c.get("/api/patients").status_code == 401
        for path in ("/ws/dashboard", "/ws/bedside/bed-01"):
            with c.websocket_connect(path) as ws:
                with pytest.raises(WebSocketDisconnect) as closed:
                    ws.receive_json()
                assert closed.value.code == 4401
        assert c.post("/api/auth/register", json={**ACCOUNT, "invite_code":"wrong"}).status_code == 403
        assert c.post("/api/auth/register", json=ACCOUNT).status_code == 201
        assert c.get("/api/auth/me").json()["name"] == ACCOUNT["name"]
        assert c.get("/api/patients").json() == []
        patient = {"patient_id":"bed-01","name":"Volunteer A","bed":"Demo bed","language":"ta","condition":"other"}
        assert c.post("/api/patients", json=patient, headers={"Origin":"https://unexpected.example"}).status_code == 403
        assert c.post("/api/patients", json=patient).status_code == 201
        with c.websocket_connect("/ws/dashboard") as ws:
            assert ws.receive_json()["patients"] == [patient]
        assert c.post("/api/auth/logout").status_code == 200
        assert c.get("/api/patients").status_code == 401
    with TestClient(create_app(settings)) as c:
        assert c.post("/api/auth/login", json={"email":ACCOUNT["email"],"password":ACCOUNT["password"]}).status_code == 200
        assert len(c.get("/api/patients").json()) == 1
        assert c.get("/api/status").json()["storage"] == "sqlite"
        assert c.post("/api/integrations/check/gemini").json()["verified"] is False


def live_app(tmp_path, **overrides):
    values = dict(auth_required=True, use_memory_storage=False, registration_code=ACCOUNT["invite_code"])
    return create_app(make_settings(tmp_path, **{**values, **overrides}))


def test_a_session_in_use_does_not_end(tmp_path, monkeypatch):
    """A phone that watches through the night must not be signed out after 8 hours."""
    clock = [1_000_000.0]
    monkeypatch.setattr(auth, "time", SimpleNamespace(time=lambda: clock[0], monotonic=time.monotonic))
    with TestClient(live_app(tmp_path, session_secure=False)) as c:
        c.post("/api/auth/register", json=ACCOUNT)
        for _ in range(24):
            clock[0] += 3600
            assert c.get("/api/auth/me").status_code == 200
        clock[0] += auth.IDLE_S + 1  # nobody used it for 8 hours
        assert c.get("/api/auth/me").status_code == 401


def test_the_open_phone_connection_keeps_the_session_alive(tmp_path, monkeypatch, tick):
    monkeypatch.setattr(ws, "AUTH_CHECK_S", 0.02)
    clock = [1_000_000.0]
    monkeypatch.setattr(auth, "time", SimpleNamespace(time=lambda: clock[0], monotonic=time.monotonic))
    with TestClient(live_app(tmp_path, session_secure=False)) as c:
        c.post("/api/auth/register", json=ACCOUNT)
        with c.websocket_connect("/ws/dashboard") as dash, c.websocket_connect("/ws/bedside/bed-01") as phone:
            assert dash.receive_json()["type"] == "snapshot"
            assert dash.receive_json()["type"] == "bedside_status"
            for _ in range(5):
                clock[0] += 3 * 3600
                phone.send_json(tick)
                assert dash.receive_json()["type"] == "tick"
                time.sleep(0.1)  # the connection is checked in the meantime
        assert c.get("/api/auth/me").status_code == 200


def test_signed_in_nurse_is_the_one_who_answers(tmp_path, event):
    with TestClient(live_app(tmp_path, session_secure=False)) as c:
        c.post("/api/auth/register", json=ACCOUNT)
        alert = c.post("/api/events", json=event).json()  # the sample patients are there
        acked = c.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Someone else"}).json()
        assert acked["acked_by"] == ACCOUNT["name"]


def test_phone_on_the_wifi_address_can_sign_in(tmp_path):
    """The page's own address is allowed without listing it; another site is not."""
    with TestClient(live_app(tmp_path), base_url="https://192.168.1.20:5174") as c:
        ok = c.post("/api/auth/register", json=ACCOUNT, headers={"Origin": "https://192.168.1.20:5174"})
        assert ok.status_code == 201 and "Secure" in ok.headers["set-cookie"]
        login = {"email": ACCOUNT["email"], "password": ACCOUNT["password"]}
        assert c.post("/api/auth/login", json=login, headers={"Origin": "https://evil.example"}).status_code == 403
        local = c.post("/api/auth/login", json=login, headers={"Origin": "http://localhost:5173"})
        assert local.status_code == 200 and "Secure" not in local.headers["set-cookie"]


def test_the_backend_makes_an_invite_code_when_none_is_set(tmp_path):
    with TestClient(live_app(tmp_path, registration_code="")) as c:
        code = (tmp_path / "data" / "invite_code.txt").read_text(encoding="utf-8").strip()
        assert len(code) >= 16
        assert c.post("/api/auth/register", json=ACCOUNT).status_code == 403
        assert c.post("/api/auth/register", json={**ACCOUNT, "invite_code": code}).status_code == 201


def test_sign_in_can_be_switched_off(tmp_path):
    with TestClient(live_app(tmp_path, auth_required=False)) as c:
        assert c.get("/api/auth/me").json() == {"email": "", "name": "", "role": "caregiver", "patient_id": None}
        assert len(c.get("/api/patients").json()) == 4
