"""A patient's own sign-in opens that patient's phone page and nothing else."""

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import create_app
from conftest import make_settings

CODE = "test-private-invite-code"
NURSE = {"email": "nurse@example.test", "password": "nurse-demo-password"}
PHONE = {"email": "phone@example.test", "password": "phone-demo-password"}
EVENT = {"ts": "2026-12-15T00:00:00Z", "score": 7, "signals": {"face": 0.8, "body": 0.5, "sound": 0.7}, "reasons": ["brow_lowering"], "duration_s": 10, "confirmed": "pending"}


def closed_with(client, url):
    with pytest.raises(WebSocketDisconnect) as err, client.websocket_connect(url) as ws:
        ws.receive_json()
    return err.value.code


def test_patient_sees_only_the_own_phone_page(tmp_path):
    settings = make_settings(tmp_path, auth_required=True, demo_seed_patients=False, use_memory_storage=False, session_secure=False, registration_code=CODE)
    with TestClient(create_app(settings)) as client:
        assert client.post("/api/auth/register", json={**NURSE, "name": "Nurse", "invite_code": CODE}).json()["role"] == "caregiver"
        for bed in ("bed-a", "bed-b"):
            client.post("/api/patients", json={"patient_id": bed, "name": f"Patient {bed}", "bed": bed, "language": "en", "condition": "other"})
        account = "/api/patients/bed-a/account"
        assert client.get(account).json() == {"email": None}
        assert client.post("/api/patients/nobody/account", json=PHONE).status_code == 404
        assert client.post(account, json=PHONE).json() == {"email": PHONE["email"]}
        assert client.post(account, json={**PHONE, "email": "second@example.test"}).status_code == 409
        other_alert = client.post("/api/events", json={**EVENT, "patient_id": "bed-b"}).json()["alert_id"]

        client.post("/api/auth/logout")
        assert client.post("/api/auth/login", json=PHONE).json()["role"] == "patient"
        assert client.get("/api/auth/me").json()["patient_id"] == "bed-a"
        assert [p["patient_id"] for p in client.get("/api/patients").json()] == ["bed-a"]
        own = client.post("/api/events", json={**EVENT, "patient_id": "bed-a"})
        assert own.status_code == 201
        assert client.post(f"/api/alerts/{own.json()['alert_id']}/confirmation", json={"confirmed": "yes"}).status_code == 200
        assert client.get("/api/tts/prompt?patient_id=bed-a").status_code == 204
        with client.websocket_connect("/ws/bedside/bed-a"):
            pass

        assert client.post("/api/events", json={**EVENT, "patient_id": "bed-b"}).status_code == 403
        assert client.post(f"/api/alerts/{other_alert}/confirmation", json={"confirmed": "no"}).status_code == 403
        assert client.get("/api/tts/prompt?patient_id=bed-b").status_code == 403
        for path in ("/api/alerts", "/api/status", "/api/patients/bed-a/handover", account, f"/api/audio/{other_alert}.mp3"):
            assert client.get(path).status_code == 403, path
        for path, body in ((f"/api/alerts/{own.json()['alert_id']}/ack", {"acked_by": "x"}), (f"/api/alerts/{other_alert}/outcome", {"outcome": "real_pain"}), ("/api/patients", {}), (account, PHONE)):
            assert client.post(path, json=body).status_code == 403, path
        assert closed_with(client, "/ws/dashboard") == 4401
        assert closed_with(client, "/ws/bedside/bed-b") == 4401

        client.post("/api/auth/login", json=NURSE)
        assert client.delete(account).json() == {"email": None}
        assert client.post("/api/auth/login", json=PHONE).status_code == 401


def test_nurse_and_patient_side_by_side_in_one_browser(tmp_path):
    settings = make_settings(tmp_path, auth_required=True, demo_seed_patients=False, use_memory_storage=False, session_secure=False, registration_code=CODE)
    phone_page = {"X-PainSense-Page": "bedside"}

    def role(client, headers=None):
        res = client.get("/api/auth/me", headers=headers)
        return res.json()["role"] if res.status_code == 200 else None

    with TestClient(create_app(settings)) as client:
        client.post("/api/auth/register", json={**NURSE, "name": "Nurse", "invite_code": CODE})
        client.post("/api/patients", json={"patient_id": "bed-a", "name": "Patient", "bed": "A", "language": "en", "condition": "other"})
        client.post("/api/patients/bed-a/account", json=PHONE)
        assert role(client, phone_page) == "caregiver"  # no patient signed in yet: the nurse may set the phone up
        client.post("/api/auth/login", json=PHONE, headers=phone_page)
        assert (role(client), role(client, phone_page)) == ("caregiver", "patient")
        assert client.get("/api/alerts", headers=phone_page).status_code == 403

        practice = client.post("/api/events", json={**EVENT, "patient_id": "bed-a", "practice": True}, headers=phone_page).json()
        assert practice["practice"] is True
        assert client.get("/api/alerts").json()[0]["practice"] is True

        client.post("/api/auth/logout", headers=phone_page)
        assert (role(client), role(client, phone_page)) == ("caregiver", "caregiver")
        client.post("/api/auth/login", json=PHONE, headers=phone_page)
        client.post("/api/auth/login", json=NURSE, headers=phone_page)  # a nurse takes the phone over
        assert role(client, phone_page) == "caregiver"
        client.post("/api/auth/logout")
        assert role(client) is None
