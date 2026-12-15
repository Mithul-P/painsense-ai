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

from ..connections import ConnectionManager
from ..models import AssistanceRequest, Alert, AlertAckMessage, AlertMessage, PainEvent, Patient, utc_now
from ..storage import Repository
from .explain import Explainer, template_explanation
from .voice import VoiceService
from .phrases import assistance_text

log = logging.getLogger("painsense.alerts")


class AlertService:
    def __init__(
        self,
        repo: Repository,
        manager: ConnectionManager,
        explainer: Explainer,
        voice: VoiceService,
        budget_s: float,
    ):
        self.repo = repo
        self.manager = manager
        self.explainer = explainer
        self.voice = voice
        self.budget_s = budget_s
        # Single-process demo: serialize acknowledgement read/modify/write.
        self._ack_lock = asyncio.Lock()
        self._create_lock = asyncio.Lock()

    async def create(self, event: PainEvent, patient: Patient, alert_id: str | None = None) -> Alert:
        async with self._create_lock:
            if alert_id:
                existing = await self.repo.get_alert(alert_id)
                if existing:
                    if existing.patient_id != event.patient_id:
                        raise PermissionError("Alert identifier belongs to another patient")
                    return existing
            return await self._create(event, patient, alert_id or str(uuid.uuid4()))

    async def _create(self, event: PainEvent, patient: Patient, alert_id: str) -> Alert:
        start = time.perf_counter()

        explanation = await self.explainer.explain(event, patient.language, timeout_s=self.budget_s)
        t_explain = time.perf_counter() - start

        remaining = self.budget_s - (time.perf_counter() - start)
        audio_url = await self.voice.alert_audio(
            alert_id, explanation.explanation_local, patient.language, timeout_s=remaining
        )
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

    async def request_assistance(self, request: AssistanceRequest, patient: Patient, request_id: str) -> Alert:
        # Direct communication bypasses fusion thresholds and third-party APIs.
        async with self._create_lock:
            existing = await self.repo.get_alert(request_id)
            if existing:
                if (existing.patient_id != patient.patient_id or existing.source != "patient_request"
                        or existing.need != request.need or existing.location != request.location
                        or existing.selection_method != request.selection_method):
                    raise PermissionError("Request identifier is already in use")
                return existing
            alert = Alert(alert_id=request_id, patient_id=patient.patient_id, created_at=utc_now(),
                          score=0, signals={"face":0,"body":0,"sound":0}, reasons=[], duration_s=0,
                          confirmed="yes", explanation=assistance_text(request.need, request.location, "en"),
                          explanation_local=assistance_text(request.need, request.location, patient.language),
                          language=patient.language, audio_url=None, status="open", acked_at=None, acked_by=None,
                          source="patient_request", need=request.need, location=request.location,
                          selection_method=request.selection_method)
            await self.repo.save_alert(alert)
            await self.manager.broadcast(AlertMessage(alert=alert))
            return alert

    async def confirm(self, alert: Alert, confirmation: str) -> Alert:
        async with self._ack_lock:
            current = await self.repo.get_alert(alert.alert_id)
            if current is None:
                raise LookupError("Alert no longer exists")
            if current.confirmed != "pending":
                return current
            event = PainEvent(patient_id=current.patient_id, ts=current.created_at,
                              score=current.score, signals=current.signals, reasons=current.reasons,
                              duration_s=current.duration_s, confirmed=confirmation)
            explanation = template_explanation(event, current.language, window=True)
            updated = current.model_copy(update={"confirmed": confirmation,
                "explanation": explanation.explanation, "explanation_local": explanation.explanation_local,
                "audio_url": None})
            await self.repo.save_alert(updated)
            await self.manager.broadcast(AlertMessage(alert=updated))
            return updated

    async def record_feedback(self, alert_id: str, outcome: str, caregiver: str) -> Alert:
        async with self._ack_lock:
            current = await self.repo.get_alert(alert_id)
            if current is None:
                raise LookupError("Alert no longer exists")
            if current.source == "patient_request":
                raise ValueError("Direct requests are not AI detections")
            if current.status != "acked":
                raise ValueError("Acknowledge the care request before recording feedback")
            updated = current.model_copy(update={"feedback": outcome, "feedback_by": caregiver, "feedback_at": utc_now()})
            await self.repo.save_alert(updated)
            await self.manager.broadcast(AlertMessage(alert=updated))
            return updated

    async def acknowledge(self, alert: Alert, acked_by: str) -> Alert:
        """Keep the first acknowledgement even when two dashboards click together."""
        async with self._ack_lock:
            current = await self.repo.get_alert(alert.alert_id)
            if current is None:
                raise LookupError("Alert no longer exists")
            if current.status == "acked":
                return current
            updated = current.model_copy(update={"status": "acked", "acked_at": utc_now(), "acked_by": acked_by})
            await self.repo.save_alert(updated)
            await self.manager.broadcast(
                AlertAckMessage(alert_id=updated.alert_id, acked_at=updated.acked_at, acked_by=acked_by)
            )
            response_s = (updated.acked_at - current.created_at).total_seconds()
            log.info("Alert %s acknowledged after %.1f s", current.alert_id[:8], response_s)
            return updated
