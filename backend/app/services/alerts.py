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
from ..models import Alert, AlertAckMessage, AlertMessage, HelpComingMessage, PainEvent, Patient, utc_now
from . import phrases
from ..storage import Repository
from .explain import Explainer
from .voice import VoiceService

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
        self._background: set[asyncio.Task] = set()  # keep references so tasks are not dropped

    async def create(self, event: PainEvent, patient: Patient) -> Alert:
        start = time.perf_counter()
        alert_id = str(uuid.uuid4())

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

    async def acknowledge(self, alert: Alert, acked_by: str) -> Alert:
        """Mark an alert acked and tell every dashboard. Acking twice keeps the first ack."""
        if alert.status == "acked":
            return alert
        updated = alert.model_copy(update={"status": "acked", "acked_at": utc_now(), "acked_by": acked_by})
        await self.repo.save_alert(updated)
        await self.manager.broadcast(
            AlertAckMessage(alert_id=updated.alert_id, acked_at=updated.acked_at, acked_by=acked_by)
        )
        response_s = (updated.acked_at - alert.created_at).total_seconds()
        log.info("Alert %s acked by %s after %.1f s", alert.alert_id[:8], acked_by, response_s)
        # Tell the patient help is coming, without making the nurse's ack wait for the voice clip.
        task = asyncio.create_task(self.tell_patient_help_is_coming(updated, acked_by))
        self._background.add(task)
        task.add_done_callback(self._background.discard)
        return updated

    async def tell_patient_help_is_coming(self, alert: Alert, acked_by: str) -> None:
        """ElevenLabs speaks "Help is coming, <name> is on the way" in the patient's language."""
        try:
            language = alert.language
            text = phrases.HELP_COMING[language].format(name=acked_by)
            audio_url = await self.voice.clip(f"{alert.alert_id}-help", text, language, timeout_s=6.0)
            message = HelpComingMessage(
                patient_id=alert.patient_id,
                alert_id=alert.alert_id,
                acked_by=acked_by,
                language=language,
                text=text,
                audio_url=audio_url,
                ts=utc_now(),
            )
            sent = await self.manager.send_to_bedside(alert.patient_id, message)
            log.info("help_coming for %s sent to %d phone(s), voice %s", alert.patient_id, sent, "ok" if audio_url else "none")
        except Exception:
            log.exception("help_coming failed for alert %s", alert.alert_id[:8])
