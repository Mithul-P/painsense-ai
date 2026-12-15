"""Gemini and ElevenLabs paths with fakes, plus the fallbacks and the time budget."""

import json
import time

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.models import PainEvent
from app.services import phrases
from app.services.explain import Explainer, add_answer, template_explanation
from conftest import EVENT, FakeElevenLabs, FakeGemini, make_settings, validate


def keyed_client(tmp_path, fake_voice: FakeElevenLabs | None = None, gemini: FakeGemini | None = None, **overrides):
    """App with both keys "set", but Gemini and ElevenLabs replaced by fakes."""
    fake_voice = fake_voice or FakeElevenLabs()
    settings = make_settings(tmp_path, gemini_api_key="test-key", elevenlabs_api_key="test-key", **overrides)
    client = TestClient(create_app(settings, voice_transport=fake_voice.transport))
    client.__enter__()
    client.app.state.explainer._client = gemini or FakeGemini(
        text=json.dumps({"explanation": "Possible pain: grimacing.", "explanation_local": "வலி இருக்கலாம்."})
    )
    return client


# --- template (no key) -----------------------------------------------------


@pytest.mark.parametrize(
    "language, expected",
    [
        ("en", "Possible pain: grimacing and groaning for 12 seconds. Patient confirmed by blinking."),
        ("ta", "சாத்தியமான வலி: 12 விநாடிகள் முகம் சுளித்தல் மற்றும் முனகல். நோயாளி கண் சிமிட்டி உறுதிப்படுத்தினார்."),
        ("hi", "संभावित दर्द: 12 सेकंड से चेहरा सिकोड़ना और कराहना। मरीज़ ने पलकें झपकाकर पुष्टि की।"),
    ],
)
def test_template_each_language(language, expected):
    result = template_explanation(PainEvent.model_validate(EVENT), language)
    assert result.source == "template"
    assert result.explanation == "Possible pain: grimacing and groaning for 12 seconds. Patient confirmed by blinking."
    assert result.explanation_local == expected


def test_template_covers_every_reason_and_confirmation():
    reasons = list(PainEvent.model_fields["reasons"].annotation.__args__[0].__args__)
    for language in ("en", "ta", "hi"):
        for confirmed in ("yes", "no", "no_response"):
            event = PainEvent.model_validate({**EVENT, "reasons": reasons, "confirmed": confirmed, "duration_s": 7.5})
            text = template_explanation(event, language).explanation_local
            assert "7.5" in text
            assert phrases.CONFIRMATION[language][confirmed] in text
        empty = PainEvent.model_validate({**EVENT, "reasons": []})
        assert phrases.NO_CUES[language] in template_explanation(empty, language).explanation_local


def test_pending_text_claims_no_answer():
    for language in ("en", "ta", "hi"):
        pending = template_explanation(PainEvent.model_validate({**EVENT, "confirmed": "pending"}), language)
        assert phrases.CONFIRMATION[language]["no_response"] not in pending.explanation_local
        assert pending.explanation_local == pending.explanation_local.strip()
        answered = add_answer(pending.explanation_local, language, "yes")
        assert answered == template_explanation(PainEvent.model_validate(EVENT), language).explanation_local


def test_prompt_texts_match_contract():
    assert phrases.PROMPT_TEXT["en"] == "Are you in pain? Blink twice for yes. Close your eyes for two seconds for no."
    assert set(phrases.PROMPT_TEXT) == {"en", "ta", "hi"}


# --- Gemini ------------------------------------------------------------------


async def test_gemini_success_used():
    explainer = Explainer("", "gemini-test", 1.0)
    fake = FakeGemini(text=json.dumps({"explanation": "Possible pain: X.", "explanation_local": "வலி: X."}))
    explainer._client = fake
    result = await explainer.explain(PainEvent.model_validate(EVENT), "ta")
    assert (result.source, result.explanation, result.explanation_local) == ("gemini", "Possible pain: X.", "வலி: X.")
    assert fake.calls[0]["model"] == "gemini-test"
    assert fake.calls[0]["config"].response_mime_type == "application/json"
    assert "Tamil" in fake.calls[0]["contents"]


async def test_gemini_english_patient_gets_same_text_twice():
    explainer = Explainer("", "gemini-test", 1.0)
    explainer._client = FakeGemini(text=json.dumps({"explanation": "Possible pain: X.", "explanation_local": "other"}))
    result = await explainer.explain(PainEvent.model_validate(EVENT), "en")
    assert result.explanation_local == result.explanation == "Possible pain: X."


@pytest.mark.parametrize(
    "fake",
    [
        FakeGemini(error=RuntimeError("quota exceeded")),
        FakeGemini(text="not json"),
        FakeGemini(text=json.dumps({"explanation": "", "explanation_local": ""})),
        FakeGemini(text="{}", delay_s=5),
    ],
    ids=["error", "bad-json", "empty", "too-slow"],
)
async def test_gemini_failures_fall_back_to_template(fake):
    explainer = Explainer("", "gemini-test", 0.3)
    explainer._client = fake
    start = time.perf_counter()
    result = await explainer.explain(PainEvent.model_validate(EVENT), "hi")
    assert time.perf_counter() - start < 1.0
    assert result.source == "template"
    assert result.explanation_local.startswith("संभावित दर्द")


# --- ElevenLabs and the full alert path ----------------------------------------


def test_with_keys_alert_has_audio(tmp_path):
    voice = FakeElevenLabs()
    client = keyed_client(tmp_path, voice)
    try:
        assert client.get("/api/health").json() == {"ok": True, "gemini": True, "elevenlabs": True, "firebase": False}
        template = template_explanation(PainEvent.model_validate(EVENT), "ta")
        with client.websocket_connect("/ws/dashboard") as ws:
            assert ws.receive_json()["type"] == "snapshot"
            alert = client.post("/api/events", json=EVENT).json()
            validate(alert, "alert")
            # Sent at once with our template sentence, never waiting for Gemini...
            assert alert["explanation"] == template.explanation
            assert alert["explanation_local"] == template.explanation_local
            assert alert["explanation_source"] == "template"
            assert alert["audio_url"] == f"/api/audio/{alert['alert_id']}.mp3"
            assert ws.receive_json()["type"] == "alert"
            # ...then upgraded in the background with Gemini's wording.
            upgrade = ws.receive_json()
            validate(upgrade, "ws_dashboard_message")
            assert upgrade == {
                "type": "alert_explanation",
                "alert_id": alert["alert_id"],
                "explanation": "Possible pain: grimacing.",
                "explanation_local": "வலி இருக்கலாம்.",
                "explanation_source": "gemini",
            }
        stored = client.get("/api/alerts", params={"patient_id": "bed-01"}).json()[0]
        assert (stored["explanation"], stored["explanation_source"]) == ("Possible pain: grimacing.", "gemini")

        audio = client.get(alert["audio_url"])
        assert audio.status_code == 200
        assert audio.headers["content-type"] == "audio/mpeg"
        assert audio.content == b"ID3fake-mp3-bytes"

        # The voice clip is made from the template sentence, so the alert is never held up by Gemini.
        # The bed comes first. The patient's name is never sent to ElevenLabs.
        spoken = [r for r in voice.requests if r["text"] == f"Ward 3, Bed 1. {template.explanation}"]
        assert spoken and spoken[0]["language_code"] == "en" and spoken[0]["model_id"] == "eleven_flash_v2_5"
        assert not any("Lakshmi" in r["text"] for r in voice.requests)
    finally:
        client.__exit__(None, None, None)


def test_voice_can_speak_the_patients_language(tmp_path):
    voice = FakeElevenLabs()
    client = keyed_client(tmp_path, voice, alert_voice="patient")
    template = template_explanation(PainEvent.model_validate(EVENT), "ta")
    try:
        client.post("/api/events", json=EVENT)
        spoken = [r for r in voice.requests if r["text"] == f"Ward 3, Bed 1. {template.explanation_local}"]
        assert spoken and spoken[0]["language_code"] == "ta"
    finally:
        client.__exit__(None, None, None)


def test_gemini_wording_keeps_an_answer_that_came_first(tmp_path):
    """The patient answers while Gemini is still writing: its sentence must not wipe the answer."""
    slow = FakeGemini(
        text=json.dumps({"explanation": "Possible pain: grimacing.", "explanation_local": "வலி இருக்கலாம்."}), delay_s=0.3
    )
    client = keyed_client(tmp_path, gemini=slow)
    try:
        with client.websocket_connect("/ws/dashboard") as ws:
            assert ws.receive_json()["type"] == "snapshot"
            alert = client.post("/api/events", json={**EVENT, "confirmed": "pending"}).json()
            client.post(f"/api/alerts/{alert['alert_id']}/confirmation", json={"confirmed": "yes"})
            assert [ws.receive_json()["type"] for _ in range(2)] == ["alert", "alert_update"]
            upgrade = ws.receive_json()
        assert upgrade["explanation"] == "Possible pain: grimacing. Patient confirmed by blinking."
        stored = client.get("/api/alerts").json()[0]
        assert stored["confirmed"] == "yes" and stored["explanation"] == upgrade["explanation"]
    finally:
        client.__exit__(None, None, None)


def test_elevenlabs_error_gives_null_audio(tmp_path):
    client = keyed_client(tmp_path, FakeElevenLabs(status=401))
    try:
        alert = client.post("/api/events", json=EVENT).json()
        assert alert["audio_url"] is None
        assert client.get("/api/tts/prompt", params={"patient_id": "bed-01"}).status_code == 204
    finally:
        client.__exit__(None, None, None)


def test_slow_services_stay_inside_budget(tmp_path):
    """Gemini and ElevenLabs both hang: the alert still arrives within the budget, with fallbacks."""
    client = keyed_client(
        tmp_path,
        FakeElevenLabs(delay_s=10),
        gemini=FakeGemini(text="{}", delay_s=10),
        gemini_timeout_s=0.5,
        elevenlabs_timeout_s=0.5,
        alert_budget_s=0.8,
    )
    try:
        start = time.perf_counter()
        alert = client.post("/api/events", json=EVENT).json()
        elapsed = time.perf_counter() - start
        assert elapsed < 1.5
        assert alert["explanation"].startswith("Possible pain: grimacing and groaning")
        assert alert["audio_url"] is None
    finally:
        client.__exit__(None, None, None)


def test_prompt_audio_made_once_per_language(tmp_path):
    voice = FakeElevenLabs()
    client = keyed_client(tmp_path, voice)
    try:
        for _ in range(3):
            r = client.get("/api/tts/prompt", params={"patient_id": "bed-01"})
            assert r.status_code == 200
            assert r.headers["content-type"] == "audio/mpeg"
        tamil = [req for req in voice.requests if req["text"] == phrases.PROMPT_TEXT["ta"]]
        assert len(tamil) == 1  # cached after the first time
        assert len(list((tmp_path / "audio").glob("prompt_ta_*.mp3"))) == 1
    finally:
        client.__exit__(None, None, None)


def test_gemini_failure_keeps_template_and_sends_no_upgrade(tmp_path):
    client = keyed_client(tmp_path, gemini=FakeGemini(error=RuntimeError("quota exceeded")))
    try:
        with client.websocket_connect("/ws/dashboard") as ws:
            assert ws.receive_json()["type"] == "snapshot"
            alert = client.post("/api/events", json=EVENT).json()
            assert ws.receive_json()["type"] == "alert"
            time.sleep(0.3)  # give the background upgrade time to fail
            client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Nurse Priya"})
            # The next message is the ack: no alert_explanation was sent in between.
            assert ws.receive_json()["type"] == "alert_ack"
        stored = client.get("/api/alerts", params={"patient_id": "bed-01"}).json()[0]
        assert stored["explanation_source"] == "template"
    finally:
        client.__exit__(None, None, None)


def test_upgrade_after_ack_keeps_the_ack(tmp_path):
    """Gemini answers after the nurse has acknowledged: the new wording must not reopen the alert."""
    slow = FakeGemini(
        text=json.dumps({"explanation": "Possible pain: grimacing.", "explanation_local": "வலி இருக்கலாம்."}),
        delay_s=0.5,
    )
    client = keyed_client(tmp_path, gemini=slow)
    try:
        with client.websocket_connect("/ws/dashboard") as ws:
            assert ws.receive_json()["type"] == "snapshot"
            alert = client.post("/api/events", json=EVENT).json()
            assert ws.receive_json()["type"] == "alert"
            client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Nurse Priya"})
            assert ws.receive_json()["type"] == "alert_ack"
            assert ws.receive_json()["type"] == "alert_explanation"
        stored = client.get("/api/alerts", params={"patient_id": "bed-01"}).json()[0]
        assert stored["status"] == "acked" and stored["acked_by"] == "Nurse Priya"
        assert stored["explanation_source"] == "gemini"
    finally:
        client.__exit__(None, None, None)
