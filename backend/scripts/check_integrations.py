"""Check the actual keys loaded by PainSense from backend/.env or the environment.

Uses fictional test content, never patient records. Gemini and voice requests
can consume a small amount of API quota. Never prints keys or raw error bodies.
"""
import asyncio
import argparse
import sys
from pathlib import Path
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx

from app.config import Settings
from app.models import PainEvent, Signals, utc_now
from app.services.explain import Explainer
from app.services.voice import VoiceService
from app.services.phrases import PROMPT_TEXT


def report(name, status, detail=""):
    print(f"{name:24} {status:15} {detail}", flush=True)


def error_detail(exc):
    # Never print exception strings, URLs, headers, or response bodies.
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        # Only print recognized provider error identifiers, never arbitrary
        # messages, response bodies, or credentials.
        try:
            detail = exc.response.json().get("detail", {})
            safe_codes = {
                "invalid_api_key": "Invalid API key; create or copy the correct key",
                "missing_permissions": "Enable Text to Speech permission for the API key",
                "quota_exceeded": "Insufficient remaining credits",
                "voice_not_found": "Configured voice not found",
                "voice_access_denied": "Configured voice is not accessible",
                "authentication_error": "Authentication failed",
                "authorization_error": "Access denied; check permissions",
                "detected_unusual_activity": "Provider flagged unusual activity; check account or contact support",
            }
            if isinstance(detail, dict):
                for field in ("status", "code", "type"):
                    value = detail.get(field)
                    if isinstance(value, str) and value in safe_codes:
                        return f"HTTP {code}: {value} — {safe_codes[value]}"
        except (ValueError, AttributeError):
            pass
    else:
        code = getattr(exc, "code", None)
    if code in (400, 404, 422):
        return f"HTTP {code}: check model, voice, input or endpoint"
    if code in (401, 403):
        return f"HTTP {code}: check API key and permissions"
    if code == 429:
        return "HTTP 429: quota/rate limit"
    if code in (500, 502, 503, 504):
        return f"HTTP {code}: temporary provider-side error; retry later"
    if isinstance(exc, (TimeoutError, httpx.TimeoutException)):
        return "Request timed out"
    if isinstance(exc, httpx.RequestError):
        return "Network/TLS connection failed"
    if isinstance(code, int):
        return f"HTTP {code}"
    return type(exc).__name__


async def check_gemini(s):
    if not s.gemini_api_key:
        report("Gemini", "NOT CONFIGURED")
        return False
    try:
        service = Explainer(s.gemini_api_key, s.gemini_model, 15)
        event = PainEvent(patient_id="integration-test", ts=utc_now(), score=7.0,
                          signals=Signals(face=.8, body=.5, sound=.7),
                          reasons=["brow_lowering"], duration_s=10, confirmed="no_response")
        result = await asyncio.wait_for(service._ask_gemini(event, "en"), timeout=20)
        report("Gemini", "PASS", f"{s.gemini_model}; structured explanation received")
        return bool(result.explanation)
    except Exception as exc:
        report("Gemini", "FAIL", error_detail(exc))
        return False


async def check_voice(s):
    if not s.elevenlabs_api_key:
        report("ElevenLabs", "NOT CONFIGURED")
        return False
    voice = VoiceService(api_key=s.elevenlabs_api_key, voice_id=s.elevenlabs_voice_id,
                         model=s.elevenlabs_model, audio_dir=s.audio_dir,
                         timeout_s=15, prompt_timeout_s=15)
    results = []
    # Sequential requests avoid unnecessary provider concurrency limits.
    for lang in ("en", "ta", "hi"):
        try:
            audio = await asyncio.wait_for(voice.synthesize(PROMPT_TEXT[lang], lang, 15), timeout=20)
            report(f"ElevenLabs ({lang})", "PASS", f"{len(audio)} audio bytes")
            results.append(bool(audio))
        except Exception as exc:
            report(f"ElevenLabs ({lang})", "FAIL", error_detail(exc))
            results.append(False)
    return all(results)


async def check_adaption(s):
    if not s.adaption_api_key:
        report("Adaption", "NOT CONFIGURED")
        return False
    try:
        async with httpx.AsyncClient(base_url="https://api.prod.adaptionlabs.ai",
            headers={"Authorization": "Bearer " + s.adaption_api_key}, timeout=15) as client:
            # Dataset lookup verifies that the configured key can access our actual dataset.
            if s.adaption_dataset_id:
                ds = await client.get(f"/api/v1/datasets/{UUID(s.adaption_dataset_id)}/status")
                ds.raise_for_status()
                status = ds.json().get("status", "unknown")
                report("Adaption", "PASS", "Dataset access verified")
                report("Dataset", str(status).upper())
            else:
                models = await client.get("/api/v1/autoscientist/models")
                models.raise_for_status()
                report("Adaption", "PASS", "Model catalog accessible")
            if s.adaption_experiment_id:
                run = await client.get(f"/api/v1/autoscientist/{UUID(s.adaption_experiment_id)}")
                run.raise_for_status()
                report("Training run", str(run.json().get("status", "unknown")).upper())
        return True
    except Exception as exc:
        report("Adaption", "FAIL", error_detail(exc))
        return False


async def main():
    s = Settings()
    print("PainSense AI — integration check (no secrets or patient data)", flush=True)
    print("Gemini and ElevenLabs tests may consume a small amount of quota.", flush=True)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=("gemini", "elevenlabs", "adaption", "all"), default="all")
    args = parser.parse_args()
    checks = {"gemini": check_gemini, "elevenlabs": check_voice, "adaption": check_adaption}
    selected = list(checks.values()) if args.provider == "all" else [checks[args.provider]]
    results = await asyncio.gather(*(check(s) for check in selected))
    print(f"Verified provider groups: {sum(results)}/{len(results)}")
    return 0 if all(results) else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
