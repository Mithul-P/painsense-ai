"""Persistent local storage for a single private hackathon ward."""
import asyncio
import sqlite3
from contextlib import closing
from pathlib import Path

from ..models import Alert, Patient
from .base import Repository


class SQLiteRepository(Repository):
    persistent = True
    storage_name = "sqlite"

    def __init__(self, path: Path, seed: list[Patient]):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(path, timeout=10)) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS patients(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS alerts(id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS alerts_patient ON alerts(patient_id, created_at);
            """)
            for patient in seed:
                db.execute("INSERT OR IGNORE INTO patients VALUES (?,?)", (patient.patient_id, patient.model_dump_json()))

    def _run(self, sql, args=()):
        with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
            return db.execute(sql, args).fetchall()

    async def list_patients(self):
        rows = await asyncio.to_thread(self._run, "SELECT payload FROM patients ORDER BY id")
        return [Patient.model_validate_json(row[0]) for row in rows]

    async def get_patient(self, patient_id):
        rows = await asyncio.to_thread(self._run, "SELECT payload FROM patients WHERE id=?", (patient_id,))
        return Patient.model_validate_json(rows[0][0]) if rows else None

    async def save_patient(self, patient):
        await asyncio.to_thread(self._run, "INSERT OR REPLACE INTO patients VALUES (?,?)", (patient.patient_id, patient.model_dump_json()))
        return patient

    async def save_alert(self, alert):
        await asyncio.to_thread(self._run, "INSERT OR REPLACE INTO alerts VALUES (?,?,?,?,?)",
            (alert.alert_id, alert.patient_id, alert.model_dump(mode="json")["created_at"], alert.status, alert.model_dump_json()))
        return alert

    async def get_alert(self, alert_id):
        rows = await asyncio.to_thread(self._run, "SELECT payload FROM alerts WHERE id=?", (alert_id,))
        return Alert.model_validate_json(rows[0][0]) if rows else None

    async def list_alerts(self, patient_id=None, limit=50):
        sql = "SELECT payload FROM alerts"
        args = ()
        if patient_id is not None:
            sql += " WHERE patient_id=?"
            args = (patient_id,)
        rows = await asyncio.to_thread(self._run, sql + " ORDER BY created_at DESC LIMIT ?", (*args, limit))
        return [Alert.model_validate_json(row[0]) for row in rows]

    async def open_alerts(self):
        rows = await asyncio.to_thread(self._run, "SELECT payload FROM alerts WHERE status='open' ORDER BY created_at DESC")
        return [Alert.model_validate_json(row[0]) for row in rows]
