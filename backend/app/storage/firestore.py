"""Firestore storage: used when FIREBASE_CREDENTIALS points to a service-account JSON.

Collections:
- patients/{patient_id}  one Patient document
- alerts/{alert_id}      one Alert document (created_at / acked_at as ISO strings)

The firebase-admin client is synchronous, so each call runs in a worker thread
(asyncio.to_thread) and never blocks the server's event loop. Alert queries
filter in Firestore and sort in Python, so no composite index has to be created
in the Firebase console.
"""

import asyncio
from pathlib import Path

from ..models import Alert, Patient
from .base import Repository


class FirestoreRepository(Repository):
    persistent = True

    def __init__(self, credentials_path: str, seed_patients: list[Patient] | None = None):
        import firebase_admin
        from firebase_admin import credentials, firestore

        if not Path(credentials_path).is_file():
            raise FileNotFoundError(f"FIREBASE_CREDENTIALS file not found: {credentials_path}")
        try:
            app = firebase_admin.get_app("painsense")
        except ValueError:
            app = firebase_admin.initialize_app(credentials.Certificate(credentials_path), name="painsense")
        self._db = firestore.client(app)
        self._seed = seed_patients or []

    async def seed_if_empty(self) -> None:
        """First run on an empty database: add the mock patients so the dashboard has beds."""

        def _seed():
            if any(True for _ in self._db.collection("patients").limit(1).stream()):
                return
            for p in self._seed:
                self._db.collection("patients").document(p.patient_id).set(p.model_dump(mode="json"))

        await asyncio.to_thread(_seed)

    async def list_patients(self) -> list[Patient]:
        def _list():
            return [Patient.model_validate(d.to_dict()) for d in self._db.collection("patients").stream()]

        return await asyncio.to_thread(_list)

    async def get_patient(self, patient_id: str) -> Patient | None:
        def _get():
            doc = self._db.collection("patients").document(patient_id).get()
            return Patient.model_validate(doc.to_dict()) if doc.exists else None

        return await asyncio.to_thread(_get)

    async def save_patient(self, patient: Patient) -> Patient:
        await asyncio.to_thread(
            lambda: self._db.collection("patients").document(patient.patient_id).set(patient.model_dump(mode="json"))
        )
        return patient

    async def save_alert(self, alert: Alert) -> Alert:
        await asyncio.to_thread(
            lambda: self._db.collection("alerts").document(alert.alert_id).set(alert.model_dump(mode="json"))
        )
        return alert

    async def get_alert(self, alert_id: str) -> Alert | None:
        def _get():
            doc = self._db.collection("alerts").document(alert_id).get()
            return Alert.model_validate(doc.to_dict()) if doc.exists else None

        return await asyncio.to_thread(_get)

    async def _query(self, field: str | None, value: str | None) -> list[Alert]:
        from google.cloud.firestore_v1.base_query import FieldFilter

        def _run():
            query = self._db.collection("alerts")
            if field:
                query = query.where(filter=FieldFilter(field, "==", value))
            alerts = [Alert.model_validate(d.to_dict()) for d in query.stream()]
            return sorted(alerts, key=lambda a: a.created_at, reverse=True)

        return await asyncio.to_thread(_run)

    async def list_alerts(self, patient_id: str | None = None, limit: int = 50) -> list[Alert]:
        alerts = await self._query("patient_id" if patient_id else None, patient_id)
        return alerts[:limit]

    async def open_alerts(self) -> list[Alert]:
        return await self._query("status", "open")
