"""Builds an Alert from a pain event: explain -> voice -> save -> broadcast.

Speed is the priority: the whole thing runs inside one time budget
(ALERT_BUDGET_S, default 2.8 s). Gemini gets at most GEMINI_TIMEOUT_S; the voice
clip gets whatever budget is left, capped at ELEVENLABS_TIMEOUT_S. Anything
too slow falls back (template sentence, audio_url null) instead of waiting.
"""

import asyncio
import logging
import time
import uuid
from contextlib import asynccontextmanager

from ..connections import ConnectionManager
from ..models import Alert, AlertAckMessage, AlertMessage, AlertUpdateMessage, PainEvent, Patient, utc_now
from ..storage import Repository
from .explain import Explainer, Explanation, add_answer
from .voice import VoiceService

log = logging.getLogger("painsense.alerts")


@asynccontextmanager
async def _locked(locks: dict[str, asyncio.Lock], key: str):
    """One task at a time per key. An answer, an ack and an outcome can arrive together, and
    each one reads the alert, changes it and saves it back."""
    lock = locks.setdefault(key, asyncio.Lock())
    try:
        async with lock:
            yield
    finally:
        if not lock.locked() and locks.get(key) is lock:
            del locks[key]


class AlertService:
    def __init__(
        self,
        repo: Repository,
        manager: ConnectionManager,
        explainer: Explainer,
        voice: VoiceService,
        budget_s: float,
        voice_language: str = "en",
    ):
        self.repo = repo
        self.manager = manager
        self.explainer = explainer
        self.voice = voice
        self.budget_s = budget_s
        self.voice_language = voice_language
        self._creating: dict[str, asyncio.Lock] = {}
        self._changing: dict[str, asyncio.Lock] = {}

    async def create(self, event: PainEvent, patient: Patient) -> Alert:
        """One alert per event_id: a phone that retries gets the alert it already made."""
        if event.event_id is None:
            return await self._create(event, patient, str(uuid.uuid4()))
        async with _locked(self._creating, event.event_id):
            existing = await self.repo.get_alert(event.event_id)
            return existing or await self._create(event, patient, event.event_id)

    def spoken_text(self, patient: Patient, explanation: Explanation) -> tuple[str, str]:
        """What the voice clip says, and its language. The bed comes first, so the caregiver
        knows where to go. No patient name: this text is sent to ElevenLabs."""
        bed = patient.bed.replace(" · ", ", ").strip()
        own = self.voice_language == "patient"
        text = explanation.explanation_local if own else explanation.explanation
        return (f"{bed}. {text}" if bed else text), (patient.language if own else "en")

    async def _create(self, event: PainEvent, patient: Patient, alert_id: str) -> Alert:
        start = time.perf_counter()

        explanation = await self.explainer.explain(event, patient.language, timeout_s=self.budget_s)
        t_explain = time.perf_counter() - start

        remaining = self.budget_s - (time.perf_counter() - start)
        text, voice_language = self.spoken_text(patient, explanation)
        audio_url = await self.voice.alert_audio(alert_id, text, voice_language, timeout_s=remaining)
        t_voice = time.perf_counter() - start - t_explain

        alert = Alert(
            alert_id=alert_id,
            patient_id=patient.patient_id,
            created_at=utc_now(),
            score=event.score,
            signals=event.signals,
            reasons=event.reasons,
            duration_s=event.duration_s,
            confirmed=event.confirmed,
            explanation=explanation.explanation,
            explanation_local=explanation.explanation_local,
            language=patient.language,
            audio_url=audio_url,
            status="open",
            acked_at=None,
            acked_by=None,
        )
        await self.repo.save_alert(alert)
        t_save = time.perf_counter() - start - t_explain - t_voice

        sent = await self.manager.broadcast(AlertMessage(alert=alert))
        total = time.perf_counter() - start
        log.info(
            "Alert %s for %s in %.0f ms (explain %.0f ms via %s, voice %.0f ms %s, save %.0f ms, "
            "sent to %d dashboards)",
            alert_id[:8],
            patient.patient_id,
            total * 1000,
            t_explain * 1000,
            explanation.source,
            t_voice * 1000,
            "ok" if audio_url else "none",
            t_save * 1000,
            sent,
        )
        return alert

    async def confirm(self, alert_id: str, confirmed: str) -> Alert | None:
        """Add the patient's answer. Only the first answer counts."""
        async with _locked(self._changing, alert_id):
            alert = await self.repo.get_alert(alert_id)
            if alert is None or alert.confirmed != "pending":
                return alert
            updated = alert.model_copy(
                update={
                    "confirmed": confirmed,
                    "explanation": add_answer(alert.explanation, "en", confirmed),
                    "explanation_local": add_answer(alert.explanation_local, alert.language, confirmed),
                }
            )
            await self.repo.save_alert(updated)
        await self.manager.broadcast(AlertUpdateMessage(alert=updated))
        return updated

    async def record_outcome(self, alert_id: str, outcome: str) -> Alert | None:
        """What the caregiver found. A later call replaces it, to correct a mistake."""
        async with _locked(self._changing, alert_id):
            alert = await self.repo.get_alert(alert_id)
            if alert is None:
                return None
            updated = alert.model_copy(update={"outcome": outcome, "outcome_at": utc_now()})
            await self.repo.save_alert(updated)
        await self.manager.broadcast(AlertUpdateMessage(alert=updated))
        return updated

    async def acknowledge(self, alert_id: str, acked_by: str) -> Alert | None:
        """Mark an alert acked and tell every dashboard. Acking twice keeps the first ack."""
        async with _locked(self._changing, alert_id):
            alert = await self.repo.get_alert(alert_id)
            if alert is None or alert.status == "acked":
                return alert
            updated = alert.model_copy(update={"status": "acked", "acked_at": utc_now(), "acked_by": acked_by})
            await self.repo.save_alert(updated)
        await self.manager.broadcast(
            AlertAckMessage(alert_id=updated.alert_id, acked_at=updated.acked_at, acked_by=acked_by)
        )
        response_s = (updated.acked_at - alert.created_at).total_seconds()
        log.info("Alert %s acked by %s after %.1f s", alert.alert_id[:8], acked_by, response_s)
        return updated
