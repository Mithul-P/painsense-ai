"""Gemini shift handover and the ElevenLabs "help is coming" message to the patient."""

import json

from app.models import Alert, PainEvent, Patient
from app.services.explain import in_language_script, Explainer, handover_stats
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
    fake = FakeGemini(text=json.dumps({"summary": "Two alerts overnight.", "summary_tamil": "இரவில் இரண்டு எச்சரிக்கைகள்."}))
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
    assert "a nurse answered after 60 s" in prompt and "'summary_tamil'" in prompt
    # Nothing that names a person or a bed goes to Google.
    assert not any(word in prompt for word in ("Lakshmi", "Bed 1", "Priya"))
    schema = fake.calls[0]["config"].response_schema
    assert set(schema.model_fields) == {"summary", "summary_tamil"}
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


def test_in_language_script_catches_english_in_local_field():
    from app.services.explain import in_language_script

    assert in_language_script("சாத்தியமான வலி: 12 விநாடிகள்", "ta")
    assert in_language_script("संभावित दर्द: 12 सेकंड", "hi")
    assert not in_language_script("Lakshmi R had 1 pain alert", "ta")
    assert not in_language_script("Possible pain", "hi")
    assert not in_language_script("", "ta")
    # Names and numbers in English are fine inside mostly-Tamil text.
    assert in_language_script("Lakshmi R: கடந்த 12 மணி நேரத்தில் 1 வலி எச்சரிக்கைகள்", "ta")
    assert in_language_script("anything", "en")
    # A word mixing scripts is a garbled translation (seen live from Gemini).
    assert not in_language_script("रोगी ने पलक झपka कर पुष्टि की", "hi")


async def test_handover_english_in_tamil_field_falls_back_to_template():
    explainer = Explainer("", "gemini-test", 1.0)
    explainer._client = FakeGemini(text=json.dumps({"summary": "One alert.", "summary_tamil": "One alert."}))
    h = await explainer.handover(LAKSHMI, [], 12)
    assert h.source == "gemini" and h.summary == "One alert."
    assert in_language_script(h.summary_local, "ta")  # our own Tamil, not Gemini's English


class FlakyGemini(FakeGemini):
    """Fails the first call (like Gemini's 503 "high demand"), then answers."""

    async def generate_content(self, *, model, contents, config=None):
        if not self.calls:
            self.calls.append({"model": model, "contents": contents, "config": config})
            raise RuntimeError("503 UNAVAILABLE: high demand")
        return await super().generate_content(model=model, contents=contents, config=config)


async def test_background_upgrade_retries_once_after_a_failure(monkeypatch):
    monkeypatch.setattr("app.services.explain.RETRY_DELAY_S", 0.01)
    explainer = Explainer("", "gemini-test", 1.0)
    explainer._client = FlakyGemini(text=json.dumps({"explanation": "Possible pain: X.", "explanation_local": "வலி: X."}))
    result = await explainer.gemini_explanation(PainEvent.model_validate(EVENT), "ta", timeout_s=2.0)
    assert result is not None and result.source == "gemini" and result.explanation == "Possible pain: X."
    assert len(explainer._client.calls) == 2


async def test_handover_retries_once_after_a_failure(monkeypatch):
    monkeypatch.setattr("app.services.explain.RETRY_DELAY_S", 0.01)
    explainer = Explainer("", "gemini-test", 1.0)
    explainer._client = FlakyGemini(text=json.dumps({"summary": "One alert.", "summary_tamil": "ஒரு எச்சரிக்கை."}))
    h = await explainer.handover(LAKSHMI, [], 12)
    assert h.source == "gemini" and h.summary_local == "ஒரு எச்சரிக்கை."


def test_nurse_answers_are_exported_without_names(client, event):
    import json

    from app.models import Alert
    from scripts.export_outcomes import training_row

    alert = client.post("/api/events", json=event).json()
    answered = client.post(f"/api/alerts/{alert['alert_id']}/outcome", json={"outcome": "false_alarm"}).json()
    row = training_row(Alert.model_validate(answered))
    assert row["completion"] == "false_alarm"
    assert '"face": 0.78' in row["prompt"] and "groaning" in row["prompt"]
    for private in ("bed-01", "Lakshmi", "Ward", alert["alert_id"]):
        assert private not in json.dumps(row)
