"""Voice service: turns text into an MP3 with ElevenLabs.

Calls ElevenLabs' official REST endpoint (POST /v1/text-to-speech/{voice_id})
with httpx, instead of the `elevenlabs` SDK package: that package contains
file paths longer than Windows' 260-character limit and does not install on
Windows without long-path support. The endpoint is the same one the SDK calls.

Files go in backend/audio_cache/:
- {alert_id}.mp3      one clip per alert
- prompt_{lang}_*.mp3 the bedside question, made once per language and reused
Without ELEVENLABS_API_KEY nothing is generated: alerts get audio_url null and
the prompt endpoint returns 204, so the browsers speak the text themselves.
"""

import asyncio
import hashlib
import logging
import re
from pathlib import Path

import httpx

log = logging.getLogger("painsense.voice")

ELEVENLABS_URL = "https://api.elevenlabs.io/v1/text-to-speech/{voice_id}"
SAFE_ID = re.compile(r"^[A-Za-z0-9-]{1,64}$")


class VoiceService:
    def __init__(
        self,
        api_key: str,
        voice_id: str,
        model: str,
        audio_dir: Path,
        timeout_s: float,
        prompt_timeout_s: float,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        self.api_key = api_key
        self.voice_id = voice_id
        self.model = model
        self.audio_dir = Path(audio_dir)
        self.timeout_s = timeout_s
        self.prompt_timeout_s = prompt_timeout_s
        self._transport = transport  # tests inject a fake transport; no network
        self._prompt_locks: dict[str, asyncio.Lock] = {}

    @property
    def enabled(self) -> bool:
        return bool(self.api_key)

    def alert_path(self, alert_id: str) -> Path | None:
        if not SAFE_ID.match(alert_id):
            return None
        return self.audio_dir / f"{alert_id}.mp3"

    def prompt_path(self, language: str, text: str) -> Path:
        """The name changes with the words, so a new question never plays an old clip."""
        return self.audio_dir / f"prompt_{language}_{hashlib.sha256(text.encode()).hexdigest()[:8]}.mp3"

    async def synthesize(self, text: str, language: str, timeout_s: float) -> bytes:
        body = {"text": text, "model_id": self.model, "language_code": language}
        async with httpx.AsyncClient(transport=self._transport, timeout=timeout_s) as client:
            response = await client.post(
                ELEVENLABS_URL.format(voice_id=self.voice_id),
                params={"output_format": "mp3_44100_128"},
                headers={"xi-api-key": self.api_key, "accept": "audio/mpeg"},
                json=body,
            )
        response.raise_for_status()
        if not response.content:
            raise ValueError("ElevenLabs returned empty audio")
        return response.content

    async def alert_audio(self, alert_id: str, text: str, language: str, timeout_s: float | None = None) -> str | None:
        """Make the alert clip. Returns audio_url, or None when off, slow or failing."""
        path = self.alert_path(alert_id)
        if not self.enabled or path is None:
            return None
        budget = self.timeout_s if timeout_s is None else min(self.timeout_s, timeout_s)
        if budget <= 0.05:
            log.warning("No time left for alert audio; sending without it")
            return None
        try:
            audio = await asyncio.wait_for(self.synthesize(text, language, budget), timeout=budget)
        except Exception as exc:
            log.warning("ElevenLabs alert audio failed (%s: %s); audio_url=null", type(exc).__name__, exc)
            return None
        try:
            self.audio_dir.mkdir(parents=True, exist_ok=True)
            path.write_bytes(audio)
        except OSError as exc:
            log.warning("Alert audio cache unavailable (%s); sending text alert", type(exc).__name__)
            return None
        return f"/api/audio/{alert_id}.mp3"

    async def clip(self, clip_id: str, text: str, language: str, timeout_s: float) -> str | None:
        """Any one-off clip (e.g. help_coming), not on the alert's time budget. Returns its URL or None."""
        path = self.alert_path(clip_id)
        if not self.enabled or path is None:
            return None
        try:
            audio = await asyncio.wait_for(self.synthesize(text, language, timeout_s), timeout=timeout_s)
        except Exception as exc:
            log.warning("ElevenLabs clip %s failed (%s: %s)", clip_id, type(exc).__name__, exc)
            return None
        try:
            self.audio_dir.mkdir(parents=True, exist_ok=True)
            path.write_bytes(audio)
        except OSError as exc:
            log.warning("Audio cache unavailable (%s); the phone speaks the text itself", type(exc).__name__)
            return None
        return f"/api/audio/{clip_id}.mp3"

    async def prompt_audio(self, language: str, text: str, speech_language: str | None = None) -> Path | None:
        """Cached bedside question for one language. None when off or failing."""
        if not self.enabled:
            return None
        path = self.prompt_path(language, text)
        if path.exists():
            return path
        lock = self._prompt_locks.setdefault(language, asyncio.Lock())
        async with lock:  # two phones asking at once make only one request
            if path.exists():
                return path
            try:
                audio = await asyncio.wait_for(
                    self.synthesize(text, speech_language or language, self.prompt_timeout_s),
                    timeout=self.prompt_timeout_s,
                )
            except Exception as exc:
                log.warning("ElevenLabs prompt audio failed for %s (%s: %s)", language, type(exc).__name__, exc)
                return None
            try:
                self.audio_dir.mkdir(parents=True, exist_ok=True)
                path.write_bytes(audio)
            except OSError as exc:
                log.warning("Prompt audio cache unavailable (%s); using browser voice", type(exc).__name__)
                return None
            return path
