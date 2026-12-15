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

from pydantic import BaseModel, create_model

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


def _handover_schema(language: str) -> type[BaseModel]:
    """Gemini's JSON schema for a handover, with the local field named after the language.

    A field called "summary_local" was often filled with English; "summary_tamil"
    leaves the model no doubt about what belongs there.
    """
    if language == "en":
        return create_model("_GeminiHandover_en", summary=(str, ...))
    field = f"summary_{LANGUAGE_NAMES[language].lower()}"
    return create_model(f"_GeminiHandover_{language}", summary=(str, ...), **{field: (str, ...)})


def _parse_handover(response, language: str) -> tuple[str, str]:
    """(english, local) from Gemini's handover response; local is "" for English."""
    schema = _handover_schema(language)
    parsed = response.parsed
    if not isinstance(parsed, schema):
        parsed = schema.model_validate_json(response.text or "")
    if language == "en":
        return parsed.summary.strip(), ""
    return parsed.summary.strip(), getattr(parsed, f"summary_{LANGUAGE_NAMES[language].lower()}").strip()


HANDOVER_TIMEOUT_S = 8.0  # not on the alert's critical path, so Gemini may take longer
RETRY_DELAY_S = 1.0  # one retry after a short pause, e.g. for Gemini's "503 high demand"
TRANSPORT_DEADLINE_MS = 30_000  # Google's minimum server deadline is 10 s; our budgets use wait_for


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
    """No patient name, bed or staff names: this text is sent to Google."""
    lines = []
    for a in sorted(alerts, key=lambda x: x.created_at):
        cues = ", ".join(phrases.CUE_LABELS["en"][c] for c in spoken_cues(a.reasons)) or "high score only"
        acked = (
            f"a nurse answered after {round((a.acked_at - a.created_at).total_seconds())} s"
            if a.acked_at
            else "NOT answered yet"
        )
        found = f" The nurse found: {phrases.OUTCOME[a.outcome]}." if a.outcome else ""
        lines.append(
            f"- {a.created_at:%H:%M} UTC, score {a.score:.1f}, cues: {cues}, {a.duration_s:g} s in total, "
            f"blink: {phrases.CONFIRMATION['en'][a.confirmed] or 'still asking.'} {acked}.{found}"
        )
    return (
        "You write the shift-handover note a nurse reads about one non-verbal patient. "
        "In 2 or 3 short, calm sentences of plain English: how many pain alerts and when, the pattern of cues, "
        "whether the patient confirmed by blinking, how fast staff responded, what the nurse found, and anything "
        "still open that the next shift must check. Do not diagnose, do not suggest medication, do not invent facts.\n"
        f"Condition: {patient.condition}.\n"
        f"Period: last {hours:g} hours. Alerts: {stats.alerts}, confirmed by blinking: {stats.confirmed}, "
        f"still open: {stats.open}, median response: "
        f"{'%d s' % stats.median_response_s if stats.median_response_s is not None else 'n/a'}.\n"
        + ("\n".join(lines) if lines else "No alerts in this period.")
        + "\nSay 'the patient'; do not use he, she or other gendered words, and do not make up a name.\n"
        + _handover_output_instruction(patient.language)
    )


def _handover_output_instruction(language: str) -> str:
    if language == "en":
        return "Return JSON with 'summary' (the English text)."
    name = LANGUAGE_NAMES[language]
    return (
        f"Return JSON with 'summary' (English) and 'summary_{name.lower()}' (the same text translated into "
        f"{name}, written in {name} script, not English)."
    )


# Unicode blocks for the scripts we expect in local-language text.
_SCRIPTS = {"ta": (0x0B80, 0x0BFF), "hi": (0x0900, 0x097F)}


def in_language_script(text: str, language: str) -> bool:
    """True when most letters in `text` are in the language's own script.

    Gemini sometimes returns the English sentence in the local field; this
    catches it so we can fall back to our own reviewed translation.
    """
    if language not in _SCRIPTS:
        return True
    lo, hi = _SCRIPTS[language]
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return False
    # A word half in Latin and half in the local script ("झपka") is a garbled translation.
    for word in text.split():
        has_native = any(lo <= ord(ch) <= hi for ch in word)
        has_latin = any("a" <= ch.lower() <= "z" for ch in word)
        if has_native and has_latin:
            return False
    native = sum(1 for ch in letters if lo <= ord(ch) <= hi)
    return native / len(letters) >= 0.5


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


def _template_sentence(event: PainEvent, language: str, window: bool = False) -> str:
    labels = [phrases.CUE_LABELS[language][c] for c in spoken_cues(event.reasons)]
    cues = _join(labels, language) if labels else phrases.NO_CUES[language]
    sentences = phrases.WINDOW_SENTENCE if window else phrases.SENTENCE
    return sentences[language].format(
        cues=cues,
        duration=_format_duration(event.duration_s),
        confirmation=phrases.CONFIRMATION[language][event.confirmed],
    ).strip()


def template_explanation(event: PainEvent, language: str, window: bool = False) -> Explanation:
    english = _template_sentence(event, "en", window)
    local = english if language == "en" else _template_sentence(event, language, window)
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
        f"Duration: {_format_duration(event.duration_s)} seconds in total, possibly with short breaks\n"
        f"Pain score: {event.score:.1f} out of 10\n"
        f"{answer}"
        f"Return JSON with 'explanation' (the English sentence) and 'explanation_local' "
        f"(the same sentence translated into {LANGUAGE_NAMES[language]}; "
        f"for English, repeat the English sentence)."
    )


async def _with_one_retry(factory, timeout_s: float):
    """Run factory() once more after RETRY_DELAY_S if it fails; all inside timeout_s.

    Only for calls off the alert's critical path (background upgrade, handover).
    Gemini sometimes answers 503 "high demand" for a moment; one retry usually works.
    """

    async def attempts():
        try:
            return await factory()
        except Exception as exc:
            log.info("Gemini call failed (%s); retrying once", type(exc).__name__)
            await asyncio.sleep(RETRY_DELAY_S)
            return await factory()

    return await asyncio.wait_for(attempts(), timeout=timeout_s)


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
                # The SDK sends this timeout to Google as a server deadline, and
                # Google rejects any deadline under 10 s (400 INVALID_ARGUMENT).
                # So keep the transport deadline at a safe 30 s and enforce our
                # real, shorter budget with asyncio.wait_for in explain()/handover().
                http_options=types.HttpOptions(timeout=TRANSPORT_DEADLINE_MS),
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
        local = parsed.explanation_local.strip()
        if not english:
            raise ValueError("Gemini returned an empty explanation")
        if language == "en":
            local = english
        elif not in_language_script(local, language):
            # Wrong language back from Gemini: keep its English, use our reviewed translation.
            log.warning("Gemini local text not in %s script; using template translation", language)
            local = _template_sentence(event, language)
        return Explanation(english, local, "gemini")

    async def handover(self, patient: Patient, alerts: list[Alert], hours: float) -> Handover:
        """Shift-handover summary of one patient's alerts: Gemini, or a template fallback."""
        stats = handover_stats(alerts)
        english = _template_handover(patient, stats, hours, "en")
        local = english if patient.language == "en" else _template_handover(patient, stats, hours, patient.language)
        source = "template"
        if self.enabled:
            try:
                from google.genai import types

                response = await _with_one_retry(
                    lambda: self._client.aio.models.generate_content(
                        model=self.model,
                        contents=build_handover_prompt(patient, alerts, hours, stats),
                        config=types.GenerateContentConfig(
                            response_mime_type="application/json",
                            response_schema=_handover_schema(patient.language),
                            temperature=0.3,
                            max_output_tokens=600,
                        ),
                    ),
                    HANDOVER_TIMEOUT_S,
                )
                gemini_english, gemini_local = _parse_handover(response, patient.language)
                if gemini_english:
                    english = gemini_english
                    if patient.language == "en":
                        local = english
                    elif in_language_script(gemini_local, patient.language):
                        local = gemini_local
                    else:  # Gemini answered in the wrong language: keep our own translation
                        log.warning("Gemini handover local text not in %s script; using template", patient.language)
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

    async def gemini_explanation(self, event: PainEvent, language: str, timeout_s: float) -> Explanation | None:
        """Gemini's wording for an alert, or None if Gemini is off, slow or fails.

        Used off the alert's critical path (the alert has already gone out with the
        template sentence), so it may wait longer than the alert budget allows.
        """
        if not self.enabled:
            return None
        try:
            return await _with_one_retry(lambda: self._ask_gemini(event, language), timeout_s)
        except Exception as exc:  # timeout, network, quota, bad JSON: keep the template text
            log.warning("Gemini upgrade failed (%s: %s); keeping template", type(exc).__name__, exc)
            return None

    async def explain(self, event: PainEvent, language: str, timeout_s: float | None = None) -> Explanation:
        if not self.enabled:
            return template_explanation(event, language)
        budget = self.timeout_s if timeout_s is None else min(self.timeout_s, timeout_s)
        try:
            return await asyncio.wait_for(self._ask_gemini(event, language), timeout=max(budget, 0.1))
        except Exception as exc:  # timeout, network, quota, bad JSON: never block the alert
            log.warning("Gemini failed (%s: %s); using template", type(exc).__name__, exc)
            return template_explanation(event, language)
