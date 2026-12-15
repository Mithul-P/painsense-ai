"""Settings, read from environment variables or backend/.env.

Every key is optional. When a key is missing, the matching feature switches
to its fallback (see README "Fallbacks"), so the server always starts.
"""

import os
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
    elevenlabs_timeout_s: float = 2.5
    prompt_timeout_s: float = 10.0
    # Language of the spoken alert: "en", or "patient" for the patient's own language.
    alert_voice: Literal["en", "patient"] = "en"

    # Adaption: offline training and read-only progress checks.
    adaption_api_key: str = ""
    adaption_dataset_id: str = "7acb3e8d-8ada-41c6-b722-be39a82fce1a"
    adaption_experiment_id: str = "c6280a06-d406-4b3e-9451-9dfb86824f64"

    # Firebase: path to the service-account JSON file. Empty = SQLite in data_dir.
    firebase_credentials: str = ""

    # Comma-separated list of web origins allowed to call the API.
    cors_origins: str = "http://localhost:5173,http://localhost:5174"

    # Total time budget for creating an alert (explanation + voice), in seconds.
    alert_budget_s: float = 2.8

    # Sign-in for nurses. New accounts need the ward's invite code; if none is set here, the
    # backend makes one and keeps it in data/invite_code.txt.
    auth_required: bool = True
    registration_code: str = ""
    session_secure: bool = True

    # The sample patients (shared/mock/patients.json) the demo page plays. Off for a real ward.
    demo_seed_patients: bool = True
    # Accounts, patients and alerts are kept in data_dir (SQLite), unless Firebase is set.
    use_memory_storage: bool = False
    data_dir: Path = BACKEND_DIR / "data"

    # Also serve the built dashboard (/) and phone page (/bedside/): one address when hosted.
    serve_pages: bool = False
    # Explicit model override for volunteer research; default is a synthetic demo model.
    fusion_model_path: Path = REPO_DIR / "training" / "bootstrap_model.json"

    audio_dir: Path = BACKEND_DIR / "audio_cache"
    seed_patients_path: Path = REPO_DIR / "shared" / "mock" / "patients.json"

    @field_validator(
        "gemini_api_key", "elevenlabs_api_key", "adaption_api_key", "firebase_credentials", "registration_code", mode="before"
    )
    @classmethod
    def _strip(cls, value: str | None) -> str:
        return (value or "").strip()

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [o.strip() for o in self.cors_origins.split(",") if o.strip()]
        name = os.getenv("CODESPACE_NAME")
        domain = os.getenv("GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN")
        if name and domain:
            origins.extend(f"https://{name}-{port}.{domain}" for port in (5173, 5174, 8000))
        return origins


@lru_cache
def get_settings() -> Settings:
    return Settings()
