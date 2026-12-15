"""Gives every patient without a sign-in their own one, for a demo on this computer.

Each gets a random password. The list is written to backend/data/demo_logins.txt, a private folder
that Git ignores. Patients who already have a sign-in are left as they are.

Run from backend/:  .venv/Scripts/python.exe scripts/demo_logins.py
"""
import asyncio
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.auth import Accounts  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.storage import create_repository  # noqa: E402


async def main() -> None:
    settings = get_settings()
    repo = await create_repository(settings)
    accounts = Accounts(settings.data_dir / "accounts.sqlite3")
    out = settings.data_dir / "demo_logins.txt"
    made = 0
    for patient in await repo.list_patients():
        if accounts.patient_email(patient.patient_id):
            print(f"{patient.name} ({patient.bed}): has a sign-in already")
            continue
        email, password = f"{patient.patient_id}@patient.test", secrets.token_urlsafe(10)
        accounts.create(email, patient.name, password, patient.patient_id)
        with out.open("a", encoding="utf-8") as f:
            f.write(f"{patient.name} | {patient.bed} | {email} | {password}\n")
        made += 1
    print(f"{made} sign-ins made. They are in {out}")


if __name__ == "__main__":
    asyncio.run(main())
