"""Verify role separation and migrated caregiver sessions."""
import pytest
from uuid import uuid4
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from app.main import create_app
from conftest import make_settings

def test_patient_isolation(tmp_path):
    settings = make_settings(tmp_path, auth_required=True, demo_seed_patients=False,
                             use_memory_storage=False, session_secure=False,
                             registration_code="test-private-invite-code")
    caregiver = {"email":"staff@example.test","password":"caregiver-demo-password",
                 "name":"Caregiver","invite_code":"test-private-invite-code"}
    credentials = {"email":"volunteer@example.test","password":"patient-demo-password"}
    with TestClient(create_app(settings)) as client:
        assert client.post("/api/auth/register",json=caregiver).status_code == 201
        for identifier in ("bed-a","bed-b"):
            patient = {"patient_id":identifier,"name":"Demo Volunteer","bed":identifier,"language":"en","condition":"other"}
            assert client.post("/api/patients",json=patient).status_code == 201
        assert client.post("/api/patients/bed-a/account",json=credentials).status_code == 201
        observation={"patient_id":"bed-a","ts":"2026-12-15T00:00:00Z","score":7,"signals":{"face":.8,"body":.5,"sound":.7},"reasons":["brow_lowering"],"duration_s":10,"confirmed":"pending"}
        alert=client.post("/api/events",json=observation).json()
        alert_id=alert["alert_id"]
        path=f"/api/alerts/{alert_id}/feedback"
        receipt_path="/api/patients/bed-a/care-receipt"
        pending=client.get(receipt_path).json()
        assert pending["alert_id"] == alert_id and pending["status"] == "open"
        assert pending["acked_by"] is None
        assert client.post(path,json={"outcome":"supported"}).status_code == 409
        assert client.post(f"/api/alerts/{alert_id}/ack",json={"acked_by":"Ignored client name"}).status_code == 200
        result=client.post(path,json={"outcome":"supported"})
        assert result.status_code == 200
        assert result.json()["feedback"] == "supported"
        assert result.json()["feedback_by"] == "Caregiver"
        assert result.json()["status"] == "acked"
        assert client.get("/api/alerts").json()[0]["feedback"] == "supported"
        assert client.post("/api/auth/logout").status_code == 200
        assert client.post("/api/auth/login",json=credentials).status_code == 401
        assert client.post("/api/auth/patient/login",json=credentials).status_code == 200
        assert client.get("/api/auth/me").json()["role"] == "patient"
        assert [p["patient_id"] for p in client.get("/api/patients").json()] == ["bed-a"]
        receipt=client.get(receipt_path).json()
        assert receipt["alert_id"] == alert_id and receipt["status"] == "acked"
        assert receipt["acked_by"] == "Caregiver" and receipt["acked_at"]
        assert set(receipt) == {"alert_id","created_at","status","acked_at","acked_by"}
        assert client.get(receipt_path,params={"alert_id":alert_id}).json() == receipt
        assert client.get("/api/patients/bed-b/care-receipt").status_code == 403
        direct={"request_id":str(uuid4()),"patient_id":"bed-b","need":"caregiver","selection_method":"touch"}
        assert client.post("/api/assistance",json=direct).status_code == 403
        assert client.get("/api/communication/voice",params={"patient_id":"bed-b","option":"water"}).status_code == 403
        assert client.post("/api/assistance",json={**direct,"patient_id":"bed-a"}).status_code == 201
        assert client.get("/api/alerts").status_code == 403
        assert client.get("/api/status").status_code == 403
        assert client.post(path,json={"outcome":"false_alarm"}).status_code == 403
        assert client.post("/api/integrations/check/gemini").status_code == 403
        assert client.get("/api/tts/prompt?patient_id=bed-b").status_code == 403
        assert client.get("/api/fusion/model").json()["clinical_validation"] is False
        event={"patient_id":"bed-b","ts":"2026-12-15T00:00:00Z","score":7,"signals":{"face":.8,"body":.5,"sound":.7},"reasons":["brow_lowering"],"duration_s":10,"confirmed":"no_response"}
        assert client.post("/api/events",json=event).status_code == 403
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/ws/dashboard"):
                pass
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/ws/bedside/bed-b"):
                pass
        with client.websocket_connect("/ws/bedside/bed-a"):
            pass
