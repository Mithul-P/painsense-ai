"""WebSocket endpoints from shared/CONTRACT.md.

/ws/bedside/{patient_id}: the phone sends a tick every second. Each tick is
    checked against the contract and forwarded unchanged to every dashboard.
    Connecting and disconnecting broadcast bedside_status online/offline.
/ws/dashboard: a caregiver screen. Gets a snapshot first, then live messages.
"""

import asyncio
import json
import logging

from anyio import CancelScope

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from ..auth import ws_authorized
from ..models import BedsideStatusMessage, SnapshotMessage, Tick, utc_now

log = logging.getLogger("painsense.ws")

router = APIRouter()

# Custom close code: the patient_id in the URL is not a known patient.
CLOSE_UNKNOWN_PATIENT = 4404


@router.websocket("/ws/bedside/{patient_id}")
async def bedside_ws(websocket: WebSocket, patient_id: str):
    state = websocket.app.state
    manager = state.manager
    if not await ws_authorized(websocket, patient_id):
        await websocket.close(code=4401)
        return
    await websocket.accept()  # accept first, so the phone sees the close code below
    if await state.repo.get_patient(patient_id) is None:
        await websocket.close(code=CLOSE_UNKNOWN_PATIENT, reason=f"Unknown patient: {patient_id}")
        return

    try:
        if manager.add_bedside(patient_id, websocket):
            await manager.broadcast(BedsideStatusMessage(patient_id=patient_id, online=True, ts=utc_now()))
        log.info("Bedside %s connected", patient_id)
        while True:
            try:
                async with asyncio.timeout(30):
                    text = await websocket.receive_text()
            except TimeoutError:
                if not await ws_authorized(websocket, patient_id):
                    await websocket.close(code=4401)
                    break
                continue
            if not await ws_authorized(websocket, patient_id):
                await websocket.close(code=4401)
                break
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
        # TestClient and ASGI shutdown can cancel the connection task instead
        # of delivering a disconnect message. Always remove the socket, and
        # shield the bounded offline broadcast from that cancellation.
        with CancelScope(shield=True):
            if manager.remove_bedside(patient_id, websocket):
                await manager.broadcast(BedsideStatusMessage(patient_id=patient_id, online=False, ts=utc_now()))
            log.info("Bedside %s disconnected", patient_id)


@router.websocket("/ws/dashboard")
async def dashboard_ws(websocket: WebSocket):
    state = websocket.app.state
    manager = state.manager
    if not await ws_authorized(websocket):
        await websocket.close(code=4401)
        return
    await websocket.accept()

    patients = await state.repo.list_patients()
    snapshot = SnapshotMessage(
        patients=patients,
        open_alerts=await state.repo.open_alerts(),
        bedsides=manager.bedside_entries([p.patient_id for p in patients]),
    )
    await websocket.send_json(snapshot.model_dump(mode="json"))

    manager.add_dashboard(websocket)
    try:
        while True:
            # Dashboards send nothing in v1; reading just notices when they leave.
            try:
                async with asyncio.timeout(15):
                    await websocket.receive_text()
            except TimeoutError:
                pass
            if not await ws_authorized(websocket):
                await websocket.close(code=4401)
                break
    except WebSocketDisconnect:
        pass
    finally:
        manager.remove_dashboard(websocket)
