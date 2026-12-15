"""REST endpoints from shared/CONTRACT.md sections 1, 3 and 4."""

import asyncio
import json
import math
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

import httpx
from fastapi.responses import FileResponse, Response

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse
from pydantic import BaseModel

from ..auth import Login, email_key, own_patient_only
from ..models import (
    AckRequest,
    Alert,
    AssistanceRequest,
    ConfirmationRequest,
    Handover,
    Health,
    OutcomeRequest,
    PainEvent,
    Patient,
    PatientMessage,
    Signals,
    utc_now,
)
from ..services import phrases
from ..services.explain import Explainer

router = APIRouter(prefix="/api")


class ServiceStatus(BaseModel):
    registered_patients: int
    connected_bedsides: int
    connected_dashboards: int
    open_alerts: int
    storage: str
    gemini_configured: bool
    elevenlabs_configured: bool
    external_services_verified: bool = False
    clinical_validation: bool = False
    verified_integrations: dict[str, bool] = {}
    adaption_configured: bool = False
    adaption_progress: dict[str, str] = {}


def _state(request: Request):
    return request.app.state


def _found(alert: Alert | None, alert_id: str) -> Alert:
    if alert is None:
        raise HTTPException(status_code=404, detail=f"Unknown alert: {alert_id}")
    return alert


@router.get("/health", response_model=Health, summary="Which services are switched on")
async def health(request: Request) -> Health:
    s = _state(request)
    return Health(ok=True, gemini=s.explainer.enabled, elevenlabs=s.voice.enabled, firebase=getattr(s.repo, "storage_name", "firestore" if s.repo.persistent else "memory") == "firestore")


@router.get("/status", response_model=ServiceStatus, summary="Operational status for the demo")
async def service_status(request: Request) -> ServiceStatus:
    s = _state(request)
    patients = await s.repo.list_patients()
    open_alerts = await s.repo.open_alerts()
    return ServiceStatus(
        registered_patients=len(patients),
        connected_bedsides=len(s.manager.online_patients()),
        connected_dashboards=len(s.manager.dashboards),
        open_alerts=len(open_alerts),
        storage=getattr(s.repo, "storage_name", "firestore" if s.repo.persistent else "memory"),
        gemini_configured=s.explainer.enabled,
        elevenlabs_configured=s.voice.enabled,
        verified_integrations=dict(s.integration_results),
        adaption_configured=bool(s.settings.adaption_api_key),
        adaption_progress=dict(s.adaption_progress),
        external_services_verified=s.integration_results.get("gemini", False) and all(s.integration_results.get("elevenlabs_" + lang, False) for lang in ("en","ta","hi")),
    )


@router.post("/integrations/check/{provider}", summary="Test an external API with fictional non-patient input")
async def check_integration(request: Request, provider: Literal["gemini", "elevenlabs_en", "elevenlabs_ta", "elevenlabs_hi", "adaption"]):
    s = _state(request)
    ok = False
    configured = bool(s.settings.adaption_api_key) if provider == "adaption" else s.explainer.enabled if provider == "gemini" else s.voice.enabled
    # Explicit, paid API check only; no patient identifiers or records are sent.
    if configured:
        try:
            if provider == "adaption":
                async with httpx.AsyncClient(base_url="https://api.prod.adaptionlabs.ai", headers={"Authorization": "Bearer " + s.settings.adaption_api_key}, timeout=10) as client:
                    models = await client.get("/api/v1/autoscientist/models")
                    models.raise_for_status()
                    ok = True
                    progress = {}
                    if s.settings.adaption_dataset_id:
                        ds = await client.get(f"/api/v1/datasets/{UUID(s.settings.adaption_dataset_id)}/status")
                        progress["dataset_status"] = str(ds.json().get("status", "unknown")) if ds.is_success else f"unavailable ({ds.status_code})"
                        ok = ok and ds.is_success
                    if s.settings.adaption_experiment_id:
                        run = await client.get(f"/api/v1/autoscientist/{UUID(s.settings.adaption_experiment_id)}")
                        progress["run_status"] = str(run.json().get("status", "unknown")) if run.is_success else f"unavailable ({run.status_code})"
                        ok = ok and run.is_success
                    s.adaption_progress = progress
            elif provider == "gemini":
                event = PainEvent(patient_id="integration-test", ts=utc_now(), score=7.0,
                                  signals=Signals(face=.8, body=.5, sound=.7), reasons=["brow_lowering"],
                                  duration_s=10, confirmed="no_response")
                diagnostic = Explainer(s.settings.gemini_api_key, s.settings.gemini_model, 12)
                result = await diagnostic.explain(event, "en", timeout_s=12)
                ok = result.source == "gemini"
            else:
                lang = provider.split("_", 1)[1]
                audio = await asyncio.wait_for(s.voice.synthesize(phrases.PROMPT_TEXT[lang], lang, 12), timeout=12)
                ok = bool(audio)
        except Exception:
            ok = False
    s.integration_results[provider] = ok
    return {"provider": provider, "configured": configured, "verified": ok}


@router.get("/fusion/model", summary="Experimental on-device fusion parameters")
async def fusion_model(request: Request):
    try:
        model = json.loads(_state(request).settings.fusion_model_path.read_text())
        coeff = model["coefficients"]
        if (model["features"] != ["face", "body", "sound"] or len(coeff) != 3
                or not all(math.isfinite(float(v)) for v in [*coeff, model["intercept"]])
                or model.get("clinical_validation") is not False):
            raise ValueError("Invalid experimental model")
        return {"features": model["features"], "coefficients": coeff,
                "intercept": model["intercept"], "purpose": model.get("purpose", "volunteer_research"),
                "clinical_validation": False}
    except (OSError, ValueError, KeyError, TypeError):
        raise HTTPException(503, "Experimental fusion model unavailable; use labelled rule fallback") from None


@router.get("/patients", response_model=list[Patient], summary="All patients")
async def list_patients(request: Request) -> list[Patient]:
    patients = await _state(request).repo.list_patients()
    user = getattr(request.state, "user", None)
    if user and user["role"] == "patient":  # a patient's own phone knows about nobody else
        return [p for p in patients if p.patient_id == user["patient_id"]]
    return patients


class PatientAccount(BaseModel):
    email: str | None  # None: this patient has no sign-in


async def _known_patient(patient_id: str, request: Request) -> Patient:
    patient = await _state(request).repo.get_patient(patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail=f"Unknown patient: {patient_id}")
    return patient


@router.get("/patients/{patient_id}/account", response_model=PatientAccount, summary="The patient's own sign-in, if there is one")
async def patient_account(patient_id: str, request: Request) -> PatientAccount:
    await _known_patient(patient_id, request)
    return PatientAccount(email=await asyncio.to_thread(_state(request).accounts.patient_email, patient_id))


@router.post("/patients/{patient_id}/account", response_model=PatientAccount, status_code=status.HTTP_201_CREATED, summary="Make a sign-in that opens only this patient's phone page")
async def create_patient_account(patient_id: str, body: Login, request: Request) -> PatientAccount:
    patient = await _known_patient(patient_id, request)
    accounts = _state(request).accounts
    if await asyncio.to_thread(accounts.patient_email, patient_id):
        raise HTTPException(409, "This patient already has a sign-in")
    user = await asyncio.to_thread(accounts.create, email_key(body.email), patient.name, body.password, patient_id)
    return PatientAccount(email=user["email"])


@router.delete("/patients/{patient_id}/account", response_model=PatientAccount, summary="Remove the patient's sign-in")
async def remove_patient_account(patient_id: str, request: Request) -> PatientAccount:
    await _known_patient(patient_id, request)
    await asyncio.to_thread(_state(request).accounts.remove_patient, patient_id)
    return PatientAccount(email=None)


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


@router.get("/patients/{patient_id}/care-receipt", summary="Patient's own care request acknowledgement")
async def care_receipt(patient_id: str, request: Request, alert_id: UUID | None = None):
    s = _state(request)
    user = getattr(request.state, "user", {})
    if user.get("role") == "patient" and user.get("patient_id") != patient_id:
        raise HTTPException(403, "Patient session does not match this bed")
    if await s.repo.get_patient(patient_id) is None:
        raise HTTPException(404, "Patient not found")
    if alert_id is not None:
        alert = await s.repo.get_alert(str(alert_id))
        if alert is not None and alert.patient_id != patient_id:
            raise HTTPException(404, "Care request not found")
    else:
        alerts = await s.repo.list_alerts(patient_id=patient_id, limit=1)
        alert = alerts[0] if alerts else None
    if alert is None:
        return None
    # Minimal receipt, not the caregiver's clinical record or feedback.
    return {key: value for key, value in alert.model_dump(mode="json").items()
            if key in {"alert_id", "created_at", "status", "acked_at", "acked_by"}}


@router.post("/assistance", status_code=201)
async def assistance(body: AssistanceRequest, request: Request):
    s = _state(request)
    user = getattr(request.state, "user", {})
    if user.get("role") == "patient" and user.get("patient_id") != body.patient_id:
        raise HTTPException(403, "Patient session does not match this bed")
    if body.location is not None and body.need != "discomfort":
        raise HTTPException(422, "Location is only for a discomfort request")
    patient = await s.repo.get_patient(body.patient_id)
    if patient is None:
        raise HTTPException(404, "Patient not found")
    try:
        identifier = str(UUID(body.request_id))
    except ValueError:
        raise HTTPException(422, "Invalid request identifier") from None
    try:
        alert = await s.alerts.request_assistance(body, patient, identifier)
    except PermissionError:
        raise HTTPException(409, "Request identifier already in use") from None
    return {"alert_id": alert.alert_id, "status": alert.status}


@router.get("/communication/voice")
async def communication_voice(patient_id: str, option: str, request: Request):
    s = _state(request)
    user = getattr(request.state, "user", {})
    if user.get("role") == "patient" and user.get("patient_id") != patient_id:
        raise HTTPException(403, "Patient session does not match this bed")
    patient = await s.repo.get_patient(patient_id)
    if patient is None:
        raise HTTPException(404, "Patient not found")
    actions = {"en":{"send":"Send request","back":"Start again"},"ta":{"send":"கோரிக்கையை அனுப்பவும்","back":"மீண்டும் தொடங்கவும்"},"hi":{"send":"अनुरोध भेजें","back":"फिर शुरू करें"}}
    labels = {**phrases.NEED_LABELS[patient.language], **phrases.LOCATION_LABELS[patient.language], **actions[patient.language]}
    if option not in labels:
        raise HTTPException(422, "Unknown communication option")
    path = await s.voice.prompt_audio(patient.language + "_communication_" + option, labels[option], speech_language=patient.language)
    return FileResponse(path, media_type="audio/mpeg") if path else Response(status_code=204)


@router.post(
    "/events",
    response_model=Alert,
    status_code=status.HTTP_201_CREATED,
    summary="Pain event from the bedside: creates an Alert and pushes it to dashboards",
)
async def create_event(event: PainEvent, request: Request) -> Alert:
    own_patient_only(request, event.patient_id)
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
    user = getattr(request.state, "user", None)  # the signed-in nurse, if sign-in is on
    name = user["name"] if user else body.acked_by
    return _found(await _state(request).alerts.acknowledge(alert_id, name), alert_id)


@router.post("/alerts/{alert_id}/confirmation", response_model=Alert, summary="The patient's answer to the question")
async def confirm_alert(alert_id: str, body: ConfirmationRequest, request: Request) -> Alert:
    if (user := getattr(request.state, "user", None)) and user["role"] == "patient":
        own_patient_only(request, _found(await _state(request).repo.get_alert(alert_id), alert_id).patient_id)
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
    own_patient_only(request, patient_id)
    s = _state(request)
    user = getattr(request.state, "user", {})
    if user.get("role") == "patient" and user.get("patient_id") != patient_id:
        raise HTTPException(403, "Patient session does not match this bed")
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
