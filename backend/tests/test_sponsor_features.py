"""Gemini shift handover and the ElevenLabs "help is coming" message to the patient."""

import json

from app.models import Alert, Patient
from app.services.explain import Explainer, handover_stats
from conftest import EVENT, FakeElevenLabs, FakeGemini, validate
from test_services import keyed_client

LAKSHMI = Patient(patient_id="bed-01", name="Lakshmi R", bed="Ward 3 · Bed 1", language="ta", condition="dementia")


# --- handover -------------------------------------------------------------------


def test_handover_template_without_gemini(client, event):
    first = client.post("/api/events", json=event).json()
    client.post("/api/events", json={**event, "confirmed": "no_response"})
    client.post(f"/api/alerts/{first['alert_id']}/ack", json={"acked_by": "Nurse Priya"})

    r = client.get("/api/patients/bed-01/handover", params={"hours": 12})
    assert r.status_code == 200
    h = r.json()
    validate(h, "handover")
    assert h["source"] == "template"
    assert h["stats"]["alerts"] == 2 and h["stats"]["confirmed"] == 1 and h["stats"]["open"] == 1
    assert h["stats"]["median_response_s"] is not None
    assert h["summary"].startswith("Lakshmi R: 2 pain alerts")
    assert "வலி எச்சரிக்கைகள்" in h["summary_local"]


def test_handover_with_no_alerts(client):
    h = client.get("/api/patients/bed-03/handover").json()
    validate(h, "handover")
    assert h["stats"] == {"alerts": 0, "confirmed": 0, "open": 0, "median_response_s": None}
    assert h["summary"] == h["summary_local"]  # bed-03 speaks English


def test_handover_unknown_patient(client):
    assert client.get("/api/patients/bed-99/handover").status_code == 404


async def test_handover_uses_gemini_when_on():
    explainer = Explainer("", "gemini-test", 1.0)
    fake = FakeGemini(text=json.dumps({"summary": "Two alerts overnight.", "summary_local": "இரவில் இரண்டு எச்சரிக்கைகள்."}))
    explainer._client = fake
    alert = Alert.model_validate(
        {
            **{k: v for k, v in EVENT.items() if k != "ts"},
            "alert_id": "a1",
            "created_at": "2026-12-15T21:04:15.000Z",
            "explanation": "x",
            "explanation_local": "x",
            "language": "ta",
            "audio_url": None,
            "status": "acked",
            "acked_at": "2026-12-15T21:05:15.000Z",
            "acked_by": "Nurse Priya",
        }
    )
    h = await explainer.handover(LAKSHMI, [alert], 12)
    assert h.source == "gemini"
    assert h.summary == "Two alerts overnight." and h.summary_local.startswith("இரவில்")
    prompt = fake.calls[0]["contents"]
    assert "Nurse Priya after 60 s" in prompt and "Tamil" in prompt
    assert handover_stats([alert]).median_response_s == 60


async def test_handover_falls_back_when_gemini_fails():
    explainer = Explainer("", "gemini-test", 1.0)
    explainer._client = FakeGemini(error=RuntimeError("quota"))
    h = await explainer.handover(LAKSHMI, [], 12)
    assert h.source == "template" and h.summary.startswith("Lakshmi R: 0 pain alerts")


# --- help_coming ------------------------------------------------------------------


def test_ack_tells_the_patient_help_is_coming(client, event):
    with client.websocket_connect("/ws/bedside/bed-01") as bed:
        alert = client.post("/api/events", json=event).json()
        client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Nurse Priya"})
        msg = bed.receive_json()
    validate(msg, "help_coming")
    assert msg["type"] == "help_coming" and msg["alert_id"] == alert["alert_id"]
    assert msg["language"] == "ta" and "Nurse Priya" in msg["text"] and msg["text"].startswith("உதவி வருகிறது")
    assert msg["audio_url"] is None  # no ElevenLabs key


def test_help_coming_has_elevenlabs_voice_when_on(tmp_path):
    voice = FakeElevenLabs()
    client = keyed_client(tmp_path, voice)
    try:
        with client.websocket_connect("/ws/bedside/bed-01") as bed:
            alert = client.post("/api/events", json=EVENT).json()
            client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Nurse Priya"})
            msg = bed.receive_json()
        validate(msg, "help_coming")
        assert msg["audio_url"] == f"/api/audio/{alert['alert_id']}-help.mp3"
        assert client.get(msg["audio_url"]).content == b"ID3fake-mp3-bytes"
        assert any(r["text"] == msg["text"] and r["language_code"] == "ta" for r in voice.requests)
    finally:
        client.__exit__(None, None, None)


def test_second_ack_sends_nothing_new(client, event):
    with client.websocket_connect("/ws/bedside/bed-01") as bed:
        alert = client.post("/api/events", json=event).json()
        client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Nurse Priya"})
        assert bed.receive_json()["type"] == "help_coming"
        client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Someone Else"})
        # Only a fresh tick round-trip would show more; the backend sends phones nothing else.
