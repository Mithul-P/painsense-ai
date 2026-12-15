"""Private ward authentication and persistent live records."""
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from app.main import create_app
from conftest import make_settings

ACCOUNT = {"email":"caregiver@example.test", "password":"a-long-demo-password", "name":"Caregiver Test", "invite_code":"test-invite-code-only"}


def test_live_auth_and_persistence(tmp_path):
    settings = make_settings(tmp_path, auth_required=True, demo_seed_patients=False, use_memory_storage=False, session_secure=False, registration_code=ACCOUNT["invite_code"])
    with TestClient(create_app(settings)) as c:
        assert c.get("/api/patients").status_code == 401
        with pytest.raises(WebSocketDisconnect):
            with c.websocket_connect("/ws/dashboard"):
                pass
        with pytest.raises(WebSocketDisconnect):
            with c.websocket_connect("/ws/bedside/bed-01"):
                pass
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
