"""Pretend to be bedside phones, so the dashboard can be demoed without a phone.

Plays shared/mock/ticks.json over /ws/bedside/{patient_id} (one connection per
patient, one tick per second, with fresh timestamps), then POSTs a pain event,
which makes the backend create an alert and push it to every dashboard.

Usage (server running on :8000, from backend/):
    python scripts/simulate.py
    python scripts/simulate.py --url https://painsense-backend.onrender.com --loops 3
    python scripts/simulate.py --patient bed-02 --interval 0.5 --no-event
"""

import argparse
import asyncio
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import httpx
import websockets

MOCK_DIR = Path(__file__).resolve().parents[2] / "shared" / "mock"


def now_iso() -> str:
    t = datetime.now(timezone.utc)
    return t.strftime("%Y-%m-%dT%H:%M:%S.") + f"{t.microsecond // 1000:03d}Z"


def ws_url(base: str, path: str) -> str:
    return base.replace("https://", "wss://", 1).replace("http://", "ws://", 1).rstrip("/") + path


async def play_patient(base: str, patient_id: str, ticks: list[dict], interval: float, loops: int) -> dict:
    """Send this patient's ticks; return the highest one (used for the pain event)."""
    async with websockets.connect(ws_url(base, f"/ws/bedside/{patient_id}")) as ws:
        print(f"[{patient_id}] connected")
        for _ in range(loops):
            for tick in ticks:
                message = {**tick, "ts": now_iso()}
                await ws.send(json.dumps(message))
                print(f"[{patient_id}] tick score={message['score']:>4}  reasons={message['reasons']}")
                await asyncio.sleep(interval)
    print(f"[{patient_id}] disconnected")
    return max(ticks, key=lambda t: t["score"])


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://localhost:8000", help="backend base URL")
    parser.add_argument("--patient", help="only this patient_id (default: every patient in ticks.json)")
    parser.add_argument("--interval", type=float, default=1.0, help="seconds between ticks")
    parser.add_argument("--loops", type=int, default=1, help="times to replay the ticks")
    parser.add_argument("--confirmed", default="yes", choices=["yes", "no", "no_response", "pending"])
    parser.add_argument("--duration", type=float, default=12, help="duration_s of the pain event")
    parser.add_argument("--no-event", action="store_true", help="send ticks only, no pain event")
    args = parser.parse_args()

    by_patient: dict[str, list[dict]] = defaultdict(list)
    for tick in json.loads((MOCK_DIR / "ticks.json").read_text(encoding="utf-8")):
        if args.patient in (None, tick["patient_id"]):
            by_patient[tick["patient_id"]].append(tick)
    if not by_patient:
        print(f"No ticks for {args.patient!r} in {MOCK_DIR / 'ticks.json'}")
        return 1

    peaks = await asyncio.gather(
        *(play_patient(args.url, pid, ticks, args.interval, args.loops) for pid, ticks in by_patient.items())
    )
    if args.no_event:
        return 0

    peak = max(peaks, key=lambda t: t["score"])
    event = {
        "patient_id": peak["patient_id"],
        "ts": now_iso(),
        "score": peak["score"],
        "signals": peak["signals"],
        "reasons": peak["reasons"],
        "duration_s": args.duration,
        "confirmed": args.confirmed,
    }
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(args.url.rstrip("/") + "/api/events", json=event)
    print(f"POST /api/events -> {response.status_code} in {response.elapsed.total_seconds() * 1000:.0f} ms")
    print(json.dumps(response.json(), ensure_ascii=False, indent=2))
    return 0 if response.status_code == 201 else 1


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # Tamil/Hindi text on Windows consoles
    sys.exit(asyncio.run(main()))
