"""Pydantic models that mirror shared/CONTRACT.md exactly.

All models forbid unknown fields, matching `additionalProperties: false` in
shared/contract.schema.json, so a wrong message gets a 422 instead of being
silently accepted.
"""

from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, PlainSerializer

Language = Literal["en", "ta", "hi"]
Condition = Literal["stroke", "dementia", "autism", "icu", "other"]
Confirmation = Literal["yes", "no", "no_response", "pending"]
AlertStatus = Literal["open", "acked"]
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


class ModalityAvailability(ContractModel):
    face: bool
    body: bool
    sound: bool


class AssessmentSummary(ContractModel):
    status: Literal["review", "watch", "low", "uncertain"]
    coverage: Unit
    available: ModalityAvailability


class Tick(ContractModel):
    type: Literal["tick"] = "tick"
    patient_id: PatientId
    ts: Timestamp
    score: Score
    signals: Signals
    reasons: Reasons
    assessment: AssessmentSummary | None = Field(default=None, exclude_if=lambda value: value is None)


class PainEvent(ContractModel):
    patient_id: PatientId
    ts: Timestamp
    score: Score
    signals: Signals
    reasons: Reasons
    duration_s: Annotated[float, Field(ge=0)]
    confirmed: Confirmation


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
    language: Language
    audio_url: str | None
    status: AlertStatus
    acked_at: Timestamp | None
    acked_by: str | None
    source: Literal["patient_request"] | None = Field(default=None, exclude_if=lambda value: value is None)
    need: Literal["water", "position", "discomfort", "temperature", "restroom", "caregiver"] | None = Field(default=None, exclude_if=lambda value: value is None)
    location: Literal["head", "chest", "abdomen", "arms", "legs", "back", "unsure"] | None = Field(default=None, exclude_if=lambda value: value is None)
    selection_method: Literal["blink", "touch", "assisted"] | None = Field(default=None, exclude_if=lambda value: value is None)
    feedback: Literal["supported", "false_alarm", "uncertain"] | None = Field(default=None, exclude_if=lambda value: value is None)
    feedback_by: str | None = Field(default=None, exclude_if=lambda value: value is None)
    feedback_at: Timestamp | None = Field(default=None, exclude_if=lambda value: value is None)


Need = Literal["water", "position", "discomfort", "temperature", "restroom", "caregiver"]
PainLocation = Literal["head", "chest", "abdomen", "arms", "legs", "back", "unsure"]
SelectionMethod = Literal["blink", "touch", "assisted"]


class AssistanceRequest(ContractModel):
    patient_id: PatientId
    request_id: Annotated[str, Field(pattern=r"^[0-9a-fA-F-]{36}$")]
    need: Need
    location: PainLocation | None = None
    selection_method: SelectionMethod


class AckRequest(ContractModel):
    acked_by: Annotated[str, Field(min_length=1)]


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


class AlertAckMessage(ContractModel):
    type: Literal["alert_ack"] = "alert_ack"
    alert_id: str
    acked_at: Timestamp
    acked_by: str


class BedsideStatusMessage(ContractModel):
    type: Literal["bedside_status"] = "bedside_status"
    patient_id: PatientId
    online: bool
    ts: Timestamp


# A tick is forwarded to dashboards unchanged, so Tick is also a dashboard message.
DashboardMessage = SnapshotMessage | Tick | AlertMessage | AlertAckMessage | PatientMessage | BedsideStatusMessage
