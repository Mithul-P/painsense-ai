"""REST endpoints from shared/CONTRACT.md sections 1 and 3."""

from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse

from ..models import (
    AckRequest,
    Alert,
    ConfirmationRequest,
    Handover,
    Health,
    OutcomeRequest,
    PainEvent,
    Patient,
    PatientMessage,
    utc_now,
)
from ..services import phrases

router = APIRouter(prefix="/api")


def _state(request: Request):
    return request.app.state


def _found(alert: Alert | None, alert_id: str) -> Alert:
    if alert is None:
        raise HTTPException(status_code=404, detail=f"Unknown alert: {alert_id}")
    return alert


@router.get("/health", response_model=Health, summary="Which services are switched on")
async def health(request: Request) -> Health:
    s = _state(request)
    return Health(ok=True, gemini=s.explainer.enabled, elevenlabs=s.voice.enabled, firebase=s.repo.persistent)


@router.get("/patients", response_model=list[Patient], summary="All patients")
async def list_patients(request: Request) -> list[Patient]:
    return await _state(request).repo.list_patients()


@router.post(
    "/patients",
    response_model=Patient,
    status_code=status.HTTP_201_CREATED,
    summary="Add a patient (an existing patient_id is replaced)",
)
async def create_patient(patient: Patient, request: Request) -> Patient:
    s = _state(request)
    saved = await s.repo.save_patient(patient)
    # Tell open dashboards at once, so a new bed appears without a reload.
    await s.manager.broadcast(PatientMessage(patient=saved))
    return saved


@router.get(
    "/patients/{patient_id}/handover",
    response_model=Handover,
    summary="Shift-handover summary of one patient's alerts (written by Gemini, or a template)",
)
async def patient_handover(
    patient_id: str, request: Request, hours: Annotated[float, Query(gt=0, le=72)] = 12
) -> Handover:
    s = _state(request)
    patient = await s.repo.get_patient(patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail=f"Unknown patient: {patient_id}")
    since = utc_now() - timedelta(hours=hours)
    alerts = [a for a in await s.repo.list_alerts(patient_id=patient_id, limit=500) if a.created_at >= since]
    return await s.explainer.handover(patient, alerts, hours)


@router.post(
    "/events",
    response_model=Alert,
    status_code=status.HTTP_201_CREATED,
    summary="Pain event from the bedside: creates an Alert and pushes it to dashboards",
)
async def create_event(event: PainEvent, request: Request) -> Alert:
    s = _state(request)
    patient = await s.repo.get_patient(event.patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail=f"Unknown patient: {event.patient_id}")
    return await s.alerts.create(event, patient)


@router.get("/alerts", response_model=list[Alert], summary="Alerts, newest first")
async def list_alerts(
    request: Request,
    patient_id: str | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
) -> list[Alert]:
    return await _state(request).repo.list_alerts(patient_id=patient_id, limit=limit)


@router.post("/alerts/{alert_id}/ack", response_model=Alert, summary="Acknowledge an alert")
async def ack_alert(alert_id: str, body: AckRequest, request: Request) -> Alert:
    return _found(await _state(request).alerts.acknowledge(alert_id, body.acked_by), alert_id)


@router.post("/alerts/{alert_id}/confirmation", response_model=Alert, summary="The patient's answer to the question")
async def confirm_alert(alert_id: str, body: ConfirmationRequest, request: Request) -> Alert:
    return _found(await _state(request).alerts.confirm(alert_id, body.confirmed), alert_id)


@router.post("/alerts/{alert_id}/outcome", response_model=Alert, summary="Was it real pain or a false alarm?")
async def alert_outcome(alert_id: str, body: OutcomeRequest, request: Request) -> Alert:
    return _found(await _state(request).alerts.record_outcome(alert_id, body.outcome), alert_id)


@router.get(
    "/tts/prompt",
    summary="Bedside question as MP3 in the patient's language (204 = no voice, use speechSynthesis)",
    responses={200: {"content": {"audio/mpeg": {}}}, 204: {"description": "No ElevenLabs voice available"}},
)
async def tts_prompt(patient_id: str, request: Request):
    s = _state(request)
    patient = await s.repo.get_patient(patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail=f"Unknown patient: {patient_id}")
    path = await s.voice.prompt_audio(patient.language, phrases.PROMPT_TEXT[patient.language])
    if path is None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    return FileResponse(path, media_type="audio/mpeg")


@router.get(
    "/audio/{alert_id}.mp3",
    summary="Voice clip for one alert",
    responses={200: {"content": {"audio/mpeg": {}}}},
)
async def alert_audio(alert_id: str, request: Request):
    path = _state(request).voice.alert_path(alert_id)
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail=f"No audio for alert: {alert_id}")
    return FileResponse(path, media_type="audio/mpeg")
