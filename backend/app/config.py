"""Settings, read from environment variables or backend/.env.

Every key is optional. When a key is missing, the matching feature switches
to its fallback (see README "Fallbacks"), so the server always starts.
"""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Gemini: writes the plain-language explanation (and its translation).
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_timeout_s: float = 1.5

    # ElevenLabs: turns text into speech.
    elevenlabs_api_key: str = ""
    elevenlabs_voice_id: str = "JBFqnCBsd6RMkjVDRZzb"
    elevenlabs_model: str = "eleven_flash_v2_5"
    elevenlabs_timeout_s: float = 1.5
    prompt_timeout_s: float = 10.0
    # Language of the spoken alert: "en", or "patient" for the patient's own language.
    alert_voice: Literal["en", "patient"] = "en"

    # Firebase: path to the service-account JSON file. Empty = in-memory storage.
    firebase_credentials: str = ""

    # Comma-separated list of web origins allowed to call the API.
    cors_origins: str = "http://localhost:5173,http://localhost:5174"

    # Total time budget for creating an alert (explanation + voice), in seconds.
    alert_budget_s: float = 2.8

    audio_dir: Path = BACKEND_DIR / "audio_cache"
    seed_patients_path: Path = REPO_DIR / "shared" / "mock" / "patients.json"

    @field_validator("gemini_api_key", "elevenlabs_api_key", "firebase_credentials", mode="before")
    @classmethod
    def _strip(cls, value: str | None) -> str:
        return (value or "").strip()

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
