"""In-memory storage: used when FIREBASE_CREDENTIALS is not set.

Data lives in Python dicts and is lost when the server restarts. Patients are
seeded from shared/mock/patients.json so the dashboard has beds to show.
"""

import json
import logging
from pathlib import Path

from ..models import Alert, Patient
from .base import Repository

log = logging.getLogger("painsense.storage")


def load_seed_patients(path: Path) -> list[Patient]:
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        log.warning("Seed file %s not found; starting with no patients", path)
        return []
    return [Patient.model_validate(p) for p in raw]


class MemoryRepository(Repository):
    persistent = False

    def __init__(self, seed_patients: list[Patient] | None = None):
        self._patients: dict[str, Patient] = {p.patient_id: p for p in seed_patients or []}
        self._alerts: dict[str, Alert] = {}

    async def list_patients(self) -> list[Patient]:
        return list(self._patients.values())

    async def get_patient(self, patient_id: str) -> Patient | None:
        return self._patients.get(patient_id)

    async def save_patient(self, patient: Patient) -> Patient:
        self._patients[patient.patient_id] = patient
        return patient

    async def save_alert(self, alert: Alert) -> Alert:
        self._alerts[alert.alert_id] = alert
        return alert

    async def get_alert(self, alert_id: str) -> Alert | None:
        return self._alerts.get(alert_id)

    def _newest_first(self, alerts) -> list[Alert]:
        return sorted(alerts, key=lambda a: a.created_at, reverse=True)

    async def list_alerts(self, patient_id: str | None = None, limit: int = 50) -> list[Alert]:
        alerts = [a for a in self._alerts.values() if patient_id is None or a.patient_id == patient_id]
        return self._newest_first(alerts)[:limit]

    async def open_alerts(self) -> list[Alert]:
        return self._newest_first(a for a in self._alerts.values() if a.status == "open")
