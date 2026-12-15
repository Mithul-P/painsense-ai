"""Explanation service: turns a pain event into one plain sentence.

With GEMINI_API_KEY: one Gemini call returns JSON with the English sentence
and its translation into the patient's language. The call has a short
timeout. Without a key, or on any error or timeout, a deterministic template
built from phrases.py is used instead, so an alert is never held up.
"""

import asyncio
import logging
import statistics
from dataclasses import dataclass


from pydantic import BaseModel

from ..models import FACE_REASONS, Alert, Handover, HandoverStats, PainEvent, Patient, utc_now
from . import phrases

log = logging.getLogger("painsense.explain")

LANGUAGE_NAMES = {"en": "English", "ta": "Tamil", "hi": "Hindi"}


@dataclass(frozen=True)
class Explanation:
    explanation: str  # always English
    explanation_local: str  # patient's language (same as English for "en")
    source: str  # "gemini" or "template", for logs and tests


class _GeminiOutput(BaseModel):
    explanation: str
    explanation_local: str


class _GeminiHandover(BaseModel):
    summary: str
    summary_local: str


HANDOVER_TIMEOUT_S = 8.0  # not on the alert's critical path, so Gemini may take longer


def handover_stats(alerts: list[Alert]) -> HandoverStats:
    responses = [(a.acked_at - a.created_at).total_seconds() for a in alerts if a.acked_at]
    return HandoverStats(
        alerts=len(alerts),
        confirmed=sum(1 for a in alerts if a.confirmed == "yes"),
        open=sum(1 for a in alerts if a.status == "open"),
        median_response_s=round(statistics.median(responses)) if responses else None,
    )


def _template_handover(patient: Patient, stats: HandoverStats, hours: float, language: str) -> str:
    response = (
        phrases.SECONDS[language].format(n=int(stats.median_response_s))
        if stats.median_response_s is not None
        else phrases.NO_RESPONSE_YET[language]
    )
    return phrases.HANDOVER[language].format(
        name=patient.name, alerts=stats.alerts, hours=f"{hours:g}", confirmed=stats.confirmed, open=stats.open, response=response
    )


def build_handover_prompt(patient: Patient, alerts: list[Alert], hours: float, stats: HandoverStats) -> str:
    lines = []
    for a in sorted(alerts, key=lambda x: x.created_at):
        cues = ", ".join(phrases.CUE_LABELS["en"][c] for c in spoken_cues(a.reasons)) or "high score only"
        acked = (
            f"acknowledged by {a.acked_by} after {round((a.acked_at - a.created_at).total_seconds())} s"
            if a.acked_at
            else "NOT acknowledged yet"
        )
        lines.append(
            f"- {a.created_at:%H:%M} UTC, score {a.score:.1f}, cues: {cues}, held {a.duration_s:g} s, "
            f"blink: {phrases.CONFIRMATION['en'][a.confirmed]} {acked}."
        )
    return (
        "You write the shift-handover note a nurse reads about one non-verbal patient. "
        "In 2 or 3 short, calm sentences of plain English: how many pain alerts and when, the pattern of cues, "
        "whether the patient confirmed by blinking, how fast staff responded, and anything still open that the "
        "next shift must check. Do not diagnose, do not suggest medication, do not invent facts.\n"
        f"Patient: {patient.name}, {patient.condition}, bed {patient.bed}.\n"
        f"Period: last {hours:g} hours. Alerts: {stats.alerts}, confirmed by blinking: {stats.confirmed}, "
        f"still open: {stats.open}, median response: "
        f"{'%d s' % stats.median_response_s if stats.median_response_s is not None else 'n/a'}.\n"
        + ("\n".join(lines) if lines else "No alerts in this period.")
        + f"\nReturn JSON with 'summary' (English) and 'summary_local' (the same text in "
        f"{LANGUAGE_NAMES[patient.language]}; for English repeat it). Keep names as written."
    )


def spoken_cues(reasons: list[str]) -> list[str]:
    """Reason codes -> cue keys, in order, with all facial codes merged into "face"."""
    cues: list[str] = []
    for code in reasons:
        key = "face" if code in FACE_REASONS else code
        if key not in cues:
            cues.append(key)
    return cues


def _format_duration(duration_s: float) -> str:
    return str(int(duration_s)) if float(duration_s).is_integer() else f"{duration_s:.1f}"


def _join(items: list[str], language: str) -> str:
    if len(items) <= 1:
        return "".join(items)
    return f"{', '.join(items[:-1])} {phrases.AND[language]} {items[-1]}"


def _template_sentence(event: PainEvent, language: str) -> str:
    labels = [phrases.CUE_LABELS[language][c] for c in spoken_cues(event.reasons)]
    cues = _join(labels, language) if labels else phrases.NO_CUES[language]
    return phrases.SENTENCE[language].format(
        cues=cues,
        duration=_format_duration(event.duration_s),
        confirmation=phrases.CONFIRMATION[language][event.confirmed],
    )


def template_explanation(event: PainEvent, language: str) -> Explanation:
    english = _template_sentence(event, "en")
    local = english if language == "en" else _template_sentence(event, language)
    return Explanation(english, local, "template")


def build_prompt(event: PainEvent, language: str) -> str:
    cues = [phrases.CUE_LABELS["en"][c] for c in spoken_cues(event.reasons)] or ["high pain score only"]
    confirmation = phrases.CONFIRMATION["en"][event.confirmed]
    return (
        "You write alerts for nurses caring for a non-verbal patient. "
        "Write ONE short, calm sentence in plain English (under 25 words) that starts with "
        "'Possible pain:' and says which cues were seen, for how long, and the blink answer. "
        "Do not diagnose, do not give medical advice, do not invent cues.\n"
        f"Cues: {', '.join(cues)}\n"
        f"Duration: {_format_duration(event.duration_s)} seconds\n"
        f"Pain score: {event.score:.1f} out of 10\n"
        f"Blink answer: {confirmation}\n"
        f"Return JSON with 'explanation' (the English sentence) and 'explanation_local' "
        f"(the same sentence translated into {LANGUAGE_NAMES[language]}; "
        f"for English, repeat the English sentence)."
    )


class Explainer:
    def __init__(self, api_key: str, model: str, timeout_s: float):
        self.model = model
        self.timeout_s = timeout_s
        self._client = None
        if api_key:
            from google import genai
            from google.genai import types

            self._client = genai.Client(
                api_key=api_key,
                http_options=types.HttpOptions(timeout=int(timeout_s * 1000)),  # milliseconds
            )

    @property
    def enabled(self) -> bool:
        return self._client is not None

    async def _ask_gemini(self, event: PainEvent, language: str) -> Explanation:
        from google.genai import types

        response = await self._client.aio.models.generate_content(
            model=self.model,
            contents=build_prompt(event, language),
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=_GeminiOutput,
                temperature=0.2,
                max_output_tokens=300,
            ),
        )
        parsed = response.parsed
        if not isinstance(parsed, _GeminiOutput):
            parsed = _GeminiOutput.model_validate_json(response.text or "")
        english = parsed.explanation.strip()
        local = parsed.explanation_local.strip() or english
        if not english:
            raise ValueError("Gemini returned an empty explanation")
        return Explanation(english, english if language == "en" else local, "gemini")

    async def handover(self, patient: Patient, alerts: list[Alert], hours: float) -> Handover:
        """Shift-handover summary of one patient's alerts: Gemini, or a template fallback."""
        stats = handover_stats(alerts)
        english = _template_handover(patient, stats, hours, "en")
        local = english if patient.language == "en" else _template_handover(patient, stats, hours, patient.language)
        source = "template"
        if self.enabled:
            try:
                from google.genai import types

                response = await asyncio.wait_for(
                    self._client.aio.models.generate_content(
                        model=self.model,
                        contents=build_handover_prompt(patient, alerts, hours, stats),
                        config=types.GenerateContentConfig(
                            response_mime_type="application/json",
                            response_schema=_GeminiHandover,
                            temperature=0.3,
                            max_output_tokens=600,
                        ),
                    ),
                    timeout=HANDOVER_TIMEOUT_S,
                )
                parsed = response.parsed
                if not isinstance(parsed, _GeminiHandover):
                    parsed = _GeminiHandover.model_validate_json(response.text or "")
                if parsed.summary.strip():
                    english = parsed.summary.strip()
                    local = english if patient.language == "en" else (parsed.summary_local.strip() or english)
                    source = "gemini"
            except Exception as exc:
                log.warning("Gemini handover failed (%s: %s); using template", type(exc).__name__, exc)
        return Handover(
            patient_id=patient.patient_id,
            generated_at=utc_now(),
            hours=hours,
            summary=english,
            summary_local=local,
            language=patient.language,
            source=source,
            stats=stats,
        )

    async def explain(self, event: PainEvent, language: str, timeout_s: float | None = None) -> Explanation:
        if not self.enabled:
            return template_explanation(event, language)
        budget = self.timeout_s if timeout_s is None else min(self.timeout_s, timeout_s)
        try:
            return await asyncio.wait_for(self._ask_gemini(event, language), timeout=max(budget, 0.1))
        except Exception as exc:  # timeout, network, quota, bad JSON: never block the alert
            log.warning("Gemini failed (%s: %s); using template", type(exc).__name__, exc)
            return template_explanation(event, language)
