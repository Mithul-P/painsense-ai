"""A text-only dashboard: connects to /ws/dashboard and prints every message.

Use it with simulate.py to see ticks and alerts arrive without the React dashboard.

    python scripts/watch_dashboard.py                      # runs until Ctrl+C
    python scripts/watch_dashboard.py --seconds 20         # stops after 20 s
    python scripts/watch_dashboard.py --url https://painsense-backend.onrender.com
"""

import argparse
import asyncio
import json
import sys

import websockets


def summarize(msg: dict) -> str:
    kind = msg.get("type")
    if kind == "snapshot":
        return f"snapshot: {len(msg['patients'])} patients, {len(msg['open_alerts'])} open alerts"
    if kind == "tick":
        return f"tick     {msg['patient_id']} score={msg['score']:>4} reasons={msg['reasons']}"
    if kind == "alert":
        a = msg["alert"]
        return (
            f"ALERT    {a['patient_id']} score={a['score']} confirmed={a['confirmed']} audio={a['audio_url']}\n"
            f"         {a['explanation']}\n         {a['explanation_local']}"
        )
    if kind == "alert_ack":
        return f"ack      {msg['alert_id'][:8]} by {msg['acked_by']}"
    if kind == "bedside_status":
        return f"bedside  {msg['patient_id']} {'online' if msg['online'] else 'offline'}"
    return json.dumps(msg, ensure_ascii=False)


async def watch(url: str, seconds: float | None) -> None:
    ws_url = url.replace("https://", "wss://", 1).replace("http://", "ws://", 1).rstrip("/") + "/ws/dashboard"
    async with websockets.connect(ws_url) as ws:
        print(f"connected to {ws_url}")
        loop = asyncio.get_running_loop()
        deadline = loop.time() + seconds if seconds else None
        while True:
            timeout = None if deadline is None else max(deadline - loop.time(), 0)
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=timeout)
            except asyncio.TimeoutError:
                return
            print(summarize(json.loads(raw)), flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://localhost:8000")
    parser.add_argument("--seconds", type=float, help="stop after this many seconds")
    args = parser.parse_args()
    try:
        asyncio.run(watch(args.url, args.seconds))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    main()
