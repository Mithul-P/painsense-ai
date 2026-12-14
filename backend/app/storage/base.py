"""The storage interface. Routes only talk to this, never to a database directly."""

from abc import ABC, abstractmethod

from ..models import Alert, Patient


class Repository(ABC):
    #: True for Firestore; reported by GET /api/health.
    persistent: bool = False

    @abstractmethod
    async def list_patients(self) -> list[Patient]: ...

    @abstractmethod
    async def get_patient(self, patient_id: str) -> Patient | None: ...

    @abstractmethod
    async def save_patient(self, patient: Patient) -> Patient:
        """Create or replace a patient."""

    @abstractmethod
    async def save_alert(self, alert: Alert) -> Alert:
        """Create or replace an alert."""

    @abstractmethod
    async def get_alert(self, alert_id: str) -> Alert | None: ...

    @abstractmethod
    async def list_alerts(self, patient_id: str | None = None, limit: int = 50) -> list[Alert]:
        """Newest first."""

    @abstractmethod
    async def open_alerts(self) -> list[Alert]:
        """Alerts with status "open", newest first."""
