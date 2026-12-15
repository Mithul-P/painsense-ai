"""WebSocket endpoints from shared/CONTRACT.md.

/ws/bedside/{patient_id}: the phone sends a tick every second. Each tick is
    checked against the contract and forwarded unchanged to every dashboard.
    Connecting and disconnecting broadcast bedside_status online/offline.
/ws/dashboard: a caregiver screen. Gets a snapshot first, then live messages.
"""

import asyncio
import json
import logging
import time

from anyio import CancelScope

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from ..auth import ws_authorized
from ..models import BedsideStatusMessage, SnapshotMessage, Tick, utc_now

log = logging.getLogger("painsense.ws")

router = APIRouter()

# Custom close code: the patient_id in the URL is not a known patient.
CLOSE_UNKNOWN_PATIENT = 4404
# Custom close code: nobody is signed in on this device (any more).
CLOSE_SIGN_IN = 4401
# How often an open connection is checked again. Each check also keeps the session alive.
AUTH_CHECK_S = 30


@router.websocket("/ws/bedside/{patient_id}")
async def bedside_ws(websocket: WebSocket, patient_id: str):
    state = websocket.app.state
    manager = state.manager
    await websocket.accept()  # accept first, so the phone sees the close codes below
    if not await ws_authorized(websocket, patient_id):
        await websocket.close(code=CLOSE_SIGN_IN)
        return
    if await state.repo.get_patient(patient_id) is None:
        await websocket.close(code=CLOSE_UNKNOWN_PATIENT, reason=f"Unknown patient: {patient_id}")
        return

    if manager.add_bedside(patient_id, websocket):
        await manager.broadcast(BedsideStatusMessage(patient_id=patient_id, online=True, ts=utc_now()))
    log.info("Bedside %s connected", patient_id)

    checked = time.monotonic()
    try:
        if manager.add_bedside(patient_id, websocket):
            await manager.broadcast(BedsideStatusMessage(patient_id=patient_id, online=True, ts=utc_now()))
        log.info("Bedside %s connected", patient_id)
        while True:
            try:
                text = await asyncio.wait_for(websocket.receive_text(), timeout=AUTH_CHECK_S)
            except TimeoutError:
                text = None
            if time.monotonic() - checked >= AUTH_CHECK_S:
                checked = time.monotonic()
                if not await ws_authorized(websocket, patient_id):
                    await websocket.close(code=CLOSE_SIGN_IN)
                    break
            if text is None:
                continue
            try:
                data = json.loads(text)
                tick = Tick.model_validate(data)
            except (json.JSONDecodeError, ValidationError) as exc:
                log.warning("Bedside %s sent an invalid tick, ignored: %s", patient_id, str(exc)[:200])
                continue
            if tick.patient_id != patient_id:
                log.warning("Bedside %s sent a tick for %s, ignored", patient_id, tick.patient_id)
                continue
            # Forward the phone's own JSON so dashboards see it exactly as sent,
            # and keep it as this patient's latest reading for future snapshots.
            manager.remember_tick(patient_id, data)
            await manager.broadcast(data)
    except WebSocketDisconnect:
        pass
    finally:
        if manager.remove_bedside(patient_id, websocket):
            # Don't wait here: the phone is gone, and one slow dashboard must not hold up its clean-up.
            manager.broadcast_soon(BedsideStatusMessage(patient_id=patient_id, online=False, ts=utc_now()))
        log.info("Bedside %s disconnected", patient_id)


@router.websocket("/ws/dashboard")
async def dashboard_ws(websocket: WebSocket):
    state = websocket.app.state
    manager = state.manager
    await websocket.accept()
    if not await ws_authorized(websocket):
        await websocket.close(code=CLOSE_SIGN_IN)
        return

    manager.add_dashboard(websocket)  # first, so nothing is lost while the snapshot is built
    try:
        patients = await state.repo.list_patients()
        snapshot = SnapshotMessage(
            patients=patients,
            open_alerts=await state.repo.open_alerts(),
            bedsides=manager.bedside_entries([p.patient_id for p in patients]),
        )
        await websocket.send_json(snapshot.model_dump(mode="json"))
        await manager.release(websocket)
        while True:
            # Dashboards send nothing in v1; reading just notices when they leave.
            try:
                await asyncio.wait_for(websocket.receive_text(), timeout=AUTH_CHECK_S)
            except TimeoutError:
                pass
            if not await ws_authorized(websocket):
                await websocket.close(code=CLOSE_SIGN_IN)
                break
    except WebSocketDisconnect:
        pass
    finally:
        manager.remove_dashboard(websocket)
