"""Write what nurses found ("Real pain" or "False alarm") as training data for Adaption.

Run from backend/:  .venv/Scripts/python.exe scripts/export_outcomes.py
One line per answered alert, in the prompt and completion form Adaption reads, the same as
training/train.py. No names, beds, patient ids or times. Nothing is uploaded: look at the file first.
"""

import argparse
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import REPO_DIR, get_settings  # noqa: E402
from app.models import Alert  # noqa: E402
from app.storage import create_repository  # noqa: E402

DEFAULT_OUT = REPO_DIR / "training" / "data" / "nurse_answers.jsonl"  # not in Git


def training_row(alert: Alert) -> dict[str, str]:
    seen = {
        "score": alert.score,
        **alert.signals.model_dump(),
        "signs": list(alert.reasons),
        "duration_s": alert.duration_s,
        "patient_answer": alert.confirmed,
    }
    return {"prompt": "Was this pain alert real pain or a false alarm? " + json.dumps(seen), "completion": alert.outcome}


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    repo = await create_repository(get_settings())
    rows = [training_row(a) for a in await repo.list_alerts(limit=100_000) if a.outcome and not a.practice and not a.request]
    if not rows:
        raise SystemExit("No nurse has answered Real pain or False alarm yet.")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    real = sum(r["completion"] == "real_pain" for r in rows)
    print(f"{len(rows)} answers ({real} real pain, {len(rows) - real} false alarms) written to {args.out}")


if __name__ == "__main__":
    asyncio.run(main())
