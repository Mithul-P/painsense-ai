"""Explanation service: turns a pain event into one plain sentence.

With GEMINI_API_KEY: one Gemini call returns JSON with the English sentence
and its translation into the patient's language. The call has a short
timeout. Without a key, or on any error or timeout, a deterministic template
built from phrases.py is used instead, so an alert is never held up.
"""

import asyncio
import logging
from dataclasses import dataclass

from pydantic import BaseModel

from ..models import FACE_REASONS, PainEvent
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
    ).strip()


def template_explanation(event: PainEvent, language: str) -> Explanation:
    english = _template_sentence(event, "en")
    local = english if language == "en" else _template_sentence(event, language)
    return Explanation(english, local, "template")


def add_answer(text: str, language: str, confirmed: str) -> str:
    """The explanation plus the patient's answer, once it is known."""
    return f"{text.strip()} {phrases.CONFIRMATION[language][confirmed]}".strip()


def build_prompt(event: PainEvent, language: str) -> str:
    cues = [phrases.CUE_LABELS["en"][c] for c in spoken_cues(event.reasons)] or ["high pain score only"]
    pending = event.confirmed == "pending"
    says = "which cues were seen and for how long" if pending else "which cues were seen, for how long, and the blink answer"
    answer = "" if pending else f"Blink answer: {phrases.CONFIRMATION['en'][event.confirmed]}\n"
    return (
        "You write alerts for nurses caring for a non-verbal patient. "
        "Write ONE short, calm sentence in plain English (under 25 words) that starts with "
        f"'Possible pain:' and says {says}. "
        "Do not diagnose, do not give medical advice, do not invent cues.\n"
        f"Cues: {', '.join(cues)}\n"
        f"Duration: {_format_duration(event.duration_s)} seconds\n"
        f"Pain score: {event.score:.1f} out of 10\n"
        f"{answer}"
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
                # This value is also sent to Google as a server deadline, and very short ones have
                # been reported to fail with a 500. The real limit is asyncio.wait_for in explain().
                http_options=types.HttpOptions(timeout=10_000),  # milliseconds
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

    async def explain(self, event: PainEvent, language: str, timeout_s: float | None = None) -> Explanation:
        if not self.enabled:
            return template_explanation(event, language)
        budget = self.timeout_s if timeout_s is None else min(self.timeout_s, timeout_s)
        try:
            return await asyncio.wait_for(self._ask_gemini(event, language), timeout=max(budget, 0.1))
        except Exception as exc:  # timeout, network, quota, bad JSON: never block the alert
            log.warning("Gemini failed (%s: %s); using template", type(exc).__name__, exc)
            return template_explanation(event, language)
