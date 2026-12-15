"""Shared test setup. No test touches the network: Gemini is a fake object and
ElevenLabs goes through httpx.MockTransport."""

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, FormatChecker

from app.config import REPO_DIR, Settings
from app.main import create_app

SCHEMA = json.loads((REPO_DIR / "shared" / "contract.schema.json").read_text(encoding="utf-8"))
MOCK_DIR = REPO_DIR / "shared" / "mock"


def validate(obj, definition: str) -> None:
    """Fail the test if obj does not match $defs/<definition> in contract.schema.json."""
    schema = {"$defs": SCHEMA["$defs"], "$ref": f"#/$defs/{definition}"}
    Draft202012Validator(schema, format_checker=FormatChecker()).validate(obj)


def make_settings(tmp_path: Path, **overrides) -> Settings:
    values = dict(
        gemini_api_key="",
        adaption_api_key="",
        elevenlabs_api_key="",
        firebase_credentials="",
        audio_dir=tmp_path / "audio",
        data_dir=tmp_path / "data",
        auth_required=False,
        demo_seed_patients=True,
        use_memory_storage=True,
        cors_origins="http://localhost:5173",
    )
    values.update(overrides)
    return Settings(_env_file=None, **values)


EVENT = {
    "patient_id": "bed-01",
    "ts": "2026-12-15T21:04:15.000Z",
    "score": 7.1,
    "signals": {"face": 0.78, "body": 0.40, "sound": 0.85},
    "reasons": ["brow_lowering", "eye_tightening", "groaning"],
    "duration_s": 12,
    "confirmed": "yes",
}

TICK = {
    "type": "tick",
    "patient_id": "bed-01",
    "ts": "2026-12-15T21:04:05.123Z",
    "score": 6.4,
    "signals": {"face": 0.72, "body": 0.35, "sound": 0.80},
    "reasons": ["brow_lowering", "groaning"],
}


@pytest.fixture
def event():
    return json.loads(json.dumps(EVENT))


@pytest.fixture
def tick():
    return json.loads(json.dumps(TICK))


@pytest.fixture
def client(tmp_path):
    """App in full fallback mode: no Gemini, no ElevenLabs, in-memory storage."""
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


class FakeElevenLabs:
    """Stands in for api.elevenlabs.io. Records every request it gets."""

    def __init__(self, status: int = 200, delay_s: float = 0.0):
        self.status = status
        self.delay_s = delay_s
        self.requests: list[dict] = []

    async def handler(self, request: httpx.Request) -> httpx.Response:
        import asyncio

        self.requests.append(json.loads(request.content))
        if self.delay_s:
            await asyncio.sleep(self.delay_s)
        if self.status != 200:
            return httpx.Response(self.status, json={"detail": "fake error"})
        return httpx.Response(200, content=b"ID3fake-mp3-bytes", headers={"content-type": "audio/mpeg"})

    @property
    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handler)


class FakeGemini:
    """Stands in for google.genai.Client: client.aio.models.generate_content(...)."""

    def __init__(self, text: str | None = None, delay_s: float = 0.0, error: Exception | None = None):
        self.text = text
        self.delay_s = delay_s
        self.error = error
        self.calls: list[dict] = []
        self.aio = self
        self.models = self

    async def generate_content(self, *, model, contents, config=None):
        import asyncio
        from types import SimpleNamespace

        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.delay_s:
            await asyncio.sleep(self.delay_s)
        if self.error:
            raise self.error
        return SimpleNamespace(text=self.text, parsed=None)
