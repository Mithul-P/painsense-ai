"""Builds an Alert from a pain event: template sentence -> voice -> save -> broadcast,
then upgrades the wording with Gemini in the background.

Speed is the priority. The alert goes out with our fixed template sentence (in
English and the patient's language), which is instant, so the nurse is never
kept waiting for an AI call. The voice clip gets the alert budget
(ALERT_BUDGET_S, default 2.8 s), capped at ELEVENLABS_TIMEOUT_S, or audio_url is
null. When Gemini is on, it is asked afterwards (up to GEMINI_UPGRADE_TIMEOUT_S);
its wording is saved on the alert and sent as an `alert_explanation` message,
so the card's text improves a few seconds later without a second alarm.
"""

import asyncio
import logging
import time
import uuid

from ..connections import ConnectionManager
from ..models import Alert, AlertAckMessage, AlertExplanationMessage, AlertMessage, HelpComingMessage, PainEvent, Patient, utc_now
from . import phrases
from ..storage import Repository
from .explain import Explainer, template_explanation
from .voice import VoiceService

log = logging.getLogger("painsense.alerts")

GEMINI_UPGRADE_TIMEOUT_S = 10.0  # off the critical path, so Gemini may take its time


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

        explanation = template_explanation(event, patient.language)  # instant; Gemini upgrades it later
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
            explanation_source="template",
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
        if self.explainer.enabled:
            self._spawn(self.upgrade_explanation(alert, event))
        return alert

    def _spawn(self, coro) -> None:
        task = asyncio.create_task(coro)
        self._background.add(task)
        task.add_done_callback(self._background.discard)

    async def upgrade_explanation(self, alert: Alert, event: PainEvent) -> None:
        """Ask Gemini for better wording; save it and tell dashboards. Never raises."""
        try:
            start = time.perf_counter()
            better = await self.explainer.gemini_explanation(event, alert.language, GEMINI_UPGRADE_TIMEOUT_S)
            if better is None:
                return
            # Re-read: the alert may have been acknowledged while Gemini was thinking.
            current = await self.repo.get_alert(alert.alert_id) or alert
            updated = current.model_copy(
                update={
                    "explanation": better.explanation,
                    "explanation_local": better.explanation_local,
                    "explanation_source": "gemini",
                }
            )
            await self.repo.save_alert(updated)
            sent = await self.manager.broadcast(
                AlertExplanationMessage(
                    alert_id=updated.alert_id,
                    explanation=updated.explanation,
                    explanation_local=updated.explanation_local,
                )
            )
            log.info(
                "Alert %s wording upgraded by Gemini in %.0f ms (sent to %d dashboards)",
                alert.alert_id[:8],
                (time.perf_counter() - start) * 1000,
                sent,
            )
        except Exception:
            log.exception("Gemini upgrade failed for alert %s", alert.alert_id[:8])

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
        self._spawn(self.tell_patient_help_is_coming(updated, acked_by))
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
