"""Regression coverage for operational status and reliability safeguards."""
import asyncio

import pytest

from app.services.voice import VoiceService
from conftest import FakeElevenLabs


def test_operational_status(client, event):
    before = client.get("/api/status")
    assert before.status_code == 200
    assert before.json() == {
        "registered_patients": 4,
        "connected_bedsides": 0,
        "connected_dashboards": 0,
        "open_alerts": 0,
        "storage": "memory",
        "gemini_configured": False,
        "elevenlabs_configured": False,
        "external_services_verified": False,
        "clinical_validation": False,
        "verified_integrations": {},
        "adaption_configured": False,
        "adaption_progress": {},
    }
    alert = client.post("/api/events", json=event).json()
    assert client.get("/api/status").json()["open_alerts"] == 1
    client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Nurse A"})
    assert client.get("/api/status").json()["open_alerts"] == 0


def test_stale_acknowledgement_cannot_overwrite_first(client, event):
    from app.models import Alert

    alert = Alert.model_validate(client.post("/api/events", json=event).json())
    service = client.app.state.alerts

    async def competing():
        return await asyncio.gather(
            service.acknowledge(alert.alert_id, "Nurse A"),
            service.acknowledge(alert.alert_id, "Nurse B"),
        )

    first, second = client.portal.call(competing)
    assert first.acked_by == second.acked_by
    assert first.acked_at == second.acked_at
    assert first.acked_by in {"Nurse A", "Nurse B"}


@pytest.mark.asyncio
async def test_audio_cache_failure_falls_back(tmp_path):
    blocked = tmp_path / "not_a_directory"
    blocked.write_text("file", encoding="utf-8")
    fake = FakeElevenLabs()
    voice = VoiceService(
        api_key="test-key", voice_id="test", model="test", audio_dir=blocked,
        timeout_s=1.0, prompt_timeout_s=1.0, transport=fake.transport,
    )
    assert await voice.alert_audio("test-alert", "Possible discomfort", "en") is None
    assert await voice.prompt_audio("en", "Are you in pain?") is None


@pytest.mark.asyncio
async def test_prompt_timeout_falls_back(tmp_path):
    fake = FakeElevenLabs(delay_s=0.25)
    voice = VoiceService(
        api_key="test-key", voice_id="test", model="test", audio_dir=tmp_path,
        timeout_s=1.0, prompt_timeout_s=0.05, transport=fake.transport,
    )
    assert await voice.prompt_audio("en", "Are you in pain?") is None
