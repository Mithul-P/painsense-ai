"""Configure the private live ward without exposing API credentials in chat or Git."""
from getpass import getpass
from pathlib import Path
import secrets
import os
import argparse

from dotenv import dotenv_values, set_key

p = argparse.ArgumentParser()
p.add_argument("--local-http", action="store_true", help="Only for local HTTP, not Codespaces.")
args = p.parse_args()
path = Path(__file__).resolve().parents[1] / ".env"
path.touch(mode=0o600, exist_ok=True)
try:
    os.chmod(path, 0o600)
except OSError:
    pass
existing = dotenv_values(path)
code = existing.get("REGISTRATION_CODE") or os.getenv("REGISTRATION_CODE")
if not code or len(code) < 16:
    code = secrets.token_urlsafe(24)
    set_key(str(path), "REGISTRATION_CODE", code)
    print("New private ward invitation code:", code)
    print("Share it only with authorized team caregivers. Do not paste it into chat.")
else:
    print("Existing ward invitation code retained. Read it locally from the configured environment if needed.")
for key, value in {"AUTH_REQUIRED":"true", "DEMO_SEED_PATIENTS":"false", "USE_MEMORY_STORAGE":"false", "SESSION_SECURE":"false" if args.local_http else "true"}.items():
    set_key(str(path), key, value)
for key in ("GEMINI_API_KEY", "ELEVENLABS_API_KEY", "ADAPTION_API_KEY"):
    if existing.get(key) or os.getenv(key):
        print(key + " already configured; leave blank to retain it.")
    value = getpass(key + " (optional, input hidden): ").strip()
    if value:
        set_key(str(path), key, value)
print("Saved backend/.env. Restart backend and test integrations in the dashboard.")
