"""Keeps track of open WebSockets and sends messages to them.

- Dashboards: every caregiver screen. Each gets every tick, alert, ack and status.
- Bedsides: phones, grouped by patient_id. A patient counts as online while at
  least one phone for that bed is connected.

A dashboard that has gone away (closed tab, lost Wi-Fi) makes send fail. Such
sockets are dropped quietly, so one dead screen never stops the others.
"""

import asyncio
import logging

import anyio
from fastapi import WebSocket
from pydantic import BaseModel

log = logging.getLogger("painsense.ws")

SEND_TIMEOUT_S = 2.0


class ConnectionManager:
    def __init__(self) -> None:
        self.dashboards: set[WebSocket] = set()
        # Messages waiting for dashboards that have not been sent their snapshot yet.
        self.held: dict[WebSocket, list[dict]] = {}
        self.bedsides: dict[str, set[WebSocket]] = {}
        # Latest tick JSON per patient, kept in memory for the dashboard snapshot.
        self.last_ticks: dict[str, dict] = {}
        self._tasks: set[asyncio.Task] = set()  # fire-and-forget sends, kept referenced until done

    # --- dashboards ---------------------------------------------------------

    def add_dashboard(self, ws: WebSocket) -> None:
        """Register before building the snapshot. Anything broadcast until release() is held
        and sent right after it, so an alert raised at that moment is never missed."""
        self.held[ws] = []
        self.dashboards.add(ws)
        log.info("Dashboard connected (%d open)", len(self.dashboards))

    async def release(self, ws: WebSocket) -> None:
        """The snapshot is out: send what was held, in order, then go live."""
        while self.held.get(ws):
            if not await self._deliver(ws, self.held[ws].pop(0)):
                return
        self.held.pop(ws, None)

    def remove_dashboard(self, ws: WebSocket) -> None:
        self.held.pop(ws, None)
        if ws in self.dashboards:
            self.dashboards.discard(ws)
            log.info("Dashboard disconnected (%d open)", len(self.dashboards))

    # --- bedsides -----------------------------------------------------------

    def add_bedside(self, patient_id: str, ws: WebSocket) -> bool:
        """Returns True if this patient just came online (first phone)."""
        sockets = self.bedsides.setdefault(patient_id, set())
        first = not sockets
        sockets.add(ws)
        return first

    def remove_bedside(self, patient_id: str, ws: WebSocket) -> bool:
        """Returns True if this patient just went offline (last phone left)."""
        sockets = self.bedsides.get(patient_id)
        if not sockets or ws not in sockets:
            return False
        sockets.discard(ws)
        if not sockets:
            del self.bedsides[patient_id]
            return True
        return False

    def online_patients(self) -> list[str]:
        return list(self.bedsides)

    def remember_tick(self, patient_id: str, tick: dict) -> None:
        self.last_ticks[patient_id] = tick

    def bedside_entries(self, patient_ids: list[str]) -> list[dict]:
        """One entry per patient for the snapshot: online now? latest tick seen?"""
        return [
            {"patient_id": pid, "online": pid in self.bedsides, "last_tick": self.last_ticks.get(pid)}
            for pid in patient_ids
        ]

    # --- sending ------------------------------------------------------------

    @staticmethod
    def to_json(message: BaseModel | dict) -> dict:
        return message.model_dump(mode="json") if isinstance(message, BaseModel) else message

    async def send(self, ws: WebSocket, message: BaseModel | dict) -> bool:
        data = self.to_json(message)
        if ws in self.held:
            self.held[ws].append(data)
            return True
        return await self._deliver(ws, data)

    async def _deliver(self, ws: WebSocket, data: dict) -> bool:
        try:
            await asyncio.wait_for(ws.send_json(data), timeout=SEND_TIMEOUT_S)
            return True
        except Exception as exc:
            log.info("Dropping dashboard after failed send (%s)", type(exc).__name__)
            self.remove_dashboard(ws)
            return False

    def broadcast_soon(self, message: BaseModel | dict) -> None:
        """Broadcast in the background, for clean-up code that must not wait (a phone leaving)."""
        task = asyncio.create_task(self.broadcast(message))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def send_to_bedside(self, patient_id: str, message: BaseModel | dict) -> int:
        """Send to every phone of one patient (e.g. help_coming). Returns how many received it."""
        data = self.to_json(message)
        sent = 0
        for ws in list(self.bedsides.get(patient_id, ())):
            try:
                await asyncio.wait_for(ws.send_json(data), timeout=SEND_TIMEOUT_S)
                sent += 1
            except Exception as exc:
                log.info("Could not reach bedside %s (%s)", patient_id, type(exc).__name__)
        return sent

    async def broadcast(self, message: BaseModel | dict) -> int:
        """Send to every dashboard at once. Returns how many received it.

        Shielded: once started it always finishes (each send is limited to SEND_TIMEOUT_S), even
        if the connection that caused it closes at that moment. Otherwise a phone that drops off
        could cut its own "offline" message short."""
        data = self.to_json(message)
        targets = list(self.dashboards)
        if not targets:
            return 0
        with anyio.CancelScope(shield=True):
            results = await asyncio.gather(*(self.send(ws, data) for ws in targets))
        return sum(results)
