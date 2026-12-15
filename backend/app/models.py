"""Pydantic models that mirror shared/CONTRACT.md exactly.

All models forbid unknown fields, matching `additionalProperties: false` in
shared/contract.schema.json, so a wrong message gets a 422 instead of being
silently accepted.
"""

from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, PlainSerializer, model_serializer, model_validator

Language = Literal["en", "ta", "hi"]
Condition = Literal["stroke", "dementia", "autism", "icu", "other"]
Confirmation = Literal["yes", "no", "no_response", "pending"]
Answer = Literal["yes", "no", "no_response"]
Outcome = Literal["real_pain", "false_alarm"]
AlertStatus = Literal["open", "acked"]
ExplanationSource = Literal["gemini", "template"]
ReasonCode = Literal[
    "brow_lowering",
    "eye_tightening",
    "nose_wrinkle",
    "lip_raise",
    "mouth_open_tense",
    "restlessness",
    "guarding",
    "rocking",
    "groaning",
    "crying",
    "screaming",
    "heavy_breathing",
]

FACE_REASONS: frozenset[str] = frozenset(
    {"brow_lowering", "eye_tightening", "nose_wrinkle", "lip_raise", "mouth_open_tense"}
)


def format_ts(value: datetime) -> str:
    """ISO 8601 UTC with milliseconds and a Z, e.g. 2026-12-15T21:04:05.123Z."""
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    value = value.astimezone(timezone.utc)
    return value.strftime("%Y-%m-%dT%H:%M:%S.") + f"{value.microsecond // 1000:03d}Z"


def _to_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


Timestamp = Annotated[datetime, AfterValidator(_to_utc), PlainSerializer(format_ts, return_type=str)]
Score = Annotated[float, Field(ge=0, le=10)]
Unit = Annotated[float, Field(ge=0, le=1)]


class ContractModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


PatientId = Annotated[str, Field(pattern=r"^[a-z0-9-]{1,32}$")]


def _unique(codes: list[str]) -> list[str]:
    if len(set(codes)) != len(codes):
        raise ValueError("reasons must not repeat a code")
    return codes


Reasons = Annotated[list[ReasonCode], AfterValidator(_unique)]


class Patient(ContractModel):
    patient_id: PatientId
    name: Annotated[str, Field(min_length=1)]
    bed: str
    language: Language
    condition: Condition


class Signals(ContractModel):
    face: Unit
    body: Unit
    sound: Unit


class Available(ContractModel):
    """Which senses the phone could use: a signal of 0 may mean "not visible"."""
    face: bool
    body: bool
    sound: bool


class Tick(ContractModel):
    type: Literal["tick"] = "tick"
    patient_id: PatientId
    ts: Timestamp
    score: Score
    signals: Signals
    reasons: Reasons
    available: Available | None = None

    @model_serializer(mode="wrap")
    def _leave_out_unknown(self, handler):
        data = handler(self)
        if data.get("available") is None:
            data.pop("available", None)  # optional in the contract, never null
        return data


class PainEvent(ContractModel):
    # Made by the phone, so a retried event never creates a second alert.
    event_id: Annotated[str, Field(pattern=r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")] | None = None
    patient_id: PatientId
    ts: Timestamp
    score: Score
    signals: Signals
    reasons: Reasons
    duration_s: Annotated[float, Field(ge=0)]
    confirmed: Confirmation
    # Made with the "Try the alert" button, not by a patient. The whole ward sees that it is practice.
    practice: bool = False


Need = Literal["water", "position", "pain", "temperature", "toilet", "nurse", "hand"]
Place = Literal["head", "chest", "belly", "arms", "legs", "back", "unsure"]


class CareRequest(ContractModel):
    """What the patient asked for on the help board, and where it hurts (only with "pain").
    "hand" is not on the board: the camera saw a raised hand."""

    need: Need
    place: Place | None = None

    @model_validator(mode="after")
    def _place_only_with_pain(self):
        if self.place and self.need != "pain":
            raise ValueError("A place belongs to pain only")
        return self


class RequestBody(CareRequest):
    # Made by the phone, so a request sent twice still makes one card.
    request_id: Annotated[str, Field(pattern=r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")]
    patient_id: PatientId


class Alert(ContractModel):
    alert_id: str
    patient_id: PatientId
    created_at: Timestamp
    score: Score
    signals: Signals
    reasons: Reasons
    duration_s: Annotated[float, Field(ge=0)]
    confirmed: Confirmation
    explanation: str
    explanation_local: str
    explanation_source: ExplanationSource = "template"
    language: Language
    audio_url: str | None
    status: AlertStatus
    acked_at: Timestamp | None
    acked_by: str | None
    # Default None, so alerts saved before outcomes existed still load.
    outcome: Outcome | None = None
    outcome_at: Timestamp | None = None
    practice: bool = False
    # Set when the patient asked for something. Then nothing was detected: score and signals are 0.
    request: CareRequest | None = None


class AckRequest(ContractModel):
    acked_by: Annotated[str, Field(min_length=1)]


class ConfirmationRequest(ContractModel):
    confirmed: Answer


class OutcomeRequest(ContractModel):
    outcome: Outcome


class Health(ContractModel):
    ok: bool
    gemini: bool
    elevenlabs: bool
    firebase: bool


# --- WebSocket messages: backend -> dashboard ---------------------------------


class BedsideEntry(ContractModel):
    patient_id: PatientId
    online: bool
    last_tick: Tick | None


class SnapshotMessage(ContractModel):
    type: Literal["snapshot"] = "snapshot"
    patients: list[Patient]
    open_alerts: list[Alert]
    bedsides: list[BedsideEntry]


class PatientMessage(ContractModel):
    type: Literal["patient"] = "patient"
    patient: Patient


class AlertMessage(ContractModel):
    type: Literal["alert"] = "alert"
    alert: Alert


class AlertUpdateMessage(ContractModel):
    type: Literal["alert_update"] = "alert_update"
    alert: Alert


class AlertAckMessage(ContractModel):
    type: Literal["alert_ack"] = "alert_ack"
    alert_id: str
    acked_at: Timestamp
    acked_by: str


class AlertExplanationMessage(ContractModel):
    """Gemini's wording replaced an alert's template sentence (sent in the background)."""

    type: Literal["alert_explanation"] = "alert_explanation"
    alert_id: str
    explanation: Annotated[str, Field(min_length=1)]
    explanation_local: Annotated[str, Field(min_length=1)]
    explanation_source: Literal["gemini"] = "gemini"


class BedsideStatusMessage(ContractModel):
    type: Literal["bedside_status"] = "bedside_status"
    patient_id: PatientId
    online: bool
    ts: Timestamp


# --- backend -> bedside ---------------------------------------------------------


class HelpComingMessage(ContractModel):
    type: Literal["help_coming"] = "help_coming"
    patient_id: PatientId
    alert_id: str
    acked_by: str
    language: Language
    text: Annotated[str, Field(min_length=1)]
    audio_url: str | None
    ts: Timestamp


# --- shift handover ---------------------------------------------------------------


class HandoverStats(ContractModel):
    alerts: Annotated[int, Field(ge=0)]
    confirmed: Annotated[int, Field(ge=0)]
    open: Annotated[int, Field(ge=0)]
    median_response_s: float | None


class Handover(ContractModel):
    patient_id: PatientId
    generated_at: Timestamp
    hours: Annotated[float, Field(gt=0)]
    summary: Annotated[str, Field(min_length=1)]
    summary_local: Annotated[str, Field(min_length=1)]
    language: Language
    source: Literal["gemini", "template"]
    stats: HandoverStats


# A tick is forwarded to dashboards unchanged, so Tick is also a dashboard message.
DashboardMessage = (
    SnapshotMessage
    | Tick
    | AlertMessage
    | AlertUpdateMessage
    | AlertAckMessage
    | AlertExplanationMessage
    | PatientMessage
    | BedsideStatusMessage
)
