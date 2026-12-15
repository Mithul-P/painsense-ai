"""Face check, part 2: how well the bedside face signal separates pain from
no-pain expressions on SynPAIN, and what tuning makes it better.

Input: the blendshape CSV written by research/extract_face.py.
Output: research/results/face.json and a printed summary.

    python research/analyze_face.py <face-blendshapes.csv> <SynPain_folds.txt>

The bedside (bedside/src/faceScore.ts) learns a patient's neutral face, then
scores five cues as the rise above neutral. SynPAIN gives exactly that: each
image is one person's neutral face next to their expression. The "NoPain"
expressions are smiles and laughs, which also squeeze the eyes, so they are a
fair test of false alarms.

Tuned on SynPAIN's own five folds: settings are chosen on four folds and
scored on the fifth, so every reported number is for faces the tuning never saw.
"Face on" means face signal >= 0.5 (the face adds at least 2.25 of 10 points).
"""

from __future__ import annotations

import csv
import itertools
import json
import re
import sys
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score

CUES = ["brow_lowering", "eye_tightening", "nose_wrinkle", "lip_raise", "mouth_open_tense"]
CURRENT = {
    "weights": {"brow_lowering": 0.25, "eye_tightening": 0.25, "nose_wrinkle": 0.2, "lip_raise": 0.15, "mouth_open_tense": 0.15},
    "full_scale_delta": 0.5,
    "dead_zone": 0.05,
    "smile_veto": 0.0,
}
FACE_ON = 0.5


def avg(b: dict, *names: str) -> np.ndarray:
    return sum(b[n] for n in names) / len(names)


def raw_cues(b: dict) -> np.ndarray:
    """Same as rawFaceCues in bedside/src/faceScore.ts, for many faces at once."""
    squint = avg(b, "eyeSquintLeft", "eyeSquintRight")
    blink = avg(b, "eyeBlinkLeft", "eyeBlinkRight")
    tension = np.maximum.reduce(
        [avg(b, "mouthStretchLeft", "mouthStretchRight"), avg(b, "mouthLowerDownLeft", "mouthLowerDownRight"), avg(b, "mouthUpperUpLeft", "mouthUpperUpRight")]
    )
    return np.stack(
        [
            avg(b, "browDownLeft", "browDownRight"),
            np.maximum(squint, 0.6 * blink),
            avg(b, "noseSneerLeft", "noseSneerRight"),
            avg(b, "mouthUpperUpLeft", "mouthUpperUpRight"),
            np.sqrt(np.clip(b["jawOpen"], 0, 1) * np.clip(tension, 0, 1)),
        ],
        axis=1,
    )


def smile(b: dict) -> np.ndarray:
    return avg(b, "mouthSmileLeft", "mouthSmileRight")


def face_signal(neutral_raw, expr_raw, smile_rise, s: dict) -> np.ndarray:
    """FaceBaseline.feed + faceSignal (combineCues), plus the optional smile check:
    the signal is scaled down by up to `smile_veto` as the smile rises above neutral."""
    cues = np.clip((expr_raw - neutral_raw - s["dead_zone"]) / s["full_scale_delta"], 0, 1)
    w = np.array([s["weights"][c] for c in CUES])
    weighted = cues @ w / w.sum()
    strongest = cues.max(axis=1)
    sig = np.clip(0.6 * strongest + 0.4 * weighted, 0, 1)
    damp = np.clip((smile_rise - s["dead_zone"]) / s["full_scale_delta"], 0, 1)
    return sig * (1 - s["smile_veto"] * damp)


def load(path: Path):
    with path.open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    by_id: dict[str, dict] = {}
    for r in rows:
        by_id.setdefault(r["id"], {})[r["side"]] = r
    pairs = [(i, d) for i, d in by_id.items() if d.get("neutral", {}).get("found") == "1" and d.get("expression", {}).get("found") == "1"]
    names = [k for k in rows[0] if k not in ("id", "pain", "gender", "age", "ethnicity", "side", "found")]

    def table(side):
        return {n: np.array([float(d[side][n]) for _, d in pairs]) for n in names}

    meta = {
        "id": np.array([i for i, _ in pairs]),
        "pain": np.array([int(d["expression"]["pain"]) for _, d in pairs]),
        "age": np.array([d["expression"]["age"] for _, d in pairs]),
        "ethnicity": np.array([d["expression"]["ethnicity"] for _, d in pairs]),
    }
    return meta, table("neutral"), table("expression"), names, len(by_id) - len(pairs)


def folds_of(path: Path, ids: np.ndarray) -> np.ndarray:
    text = path.read_text(encoding="utf-8")
    fold = {}
    for name, body in re.findall(r"(fold\d+)\s*\[([^\]]*)\]", text):
        for i in re.findall(r"\d{10}", body):
            fold[i] = int(name[4:])
    return np.array([fold.get(i, 0) for i in ids])


def settings_grid():
    # Keeps the bedside's cue weights and tunes only scale, dead zone and the smile check
    # (a full weight search is ~18,000 settings per fold and too slow to be worth it here).
    for fsd, dz, veto in itertools.product((0.2, 0.3, 0.4, 0.5), (0.0, 0.02, 0.05), (0.0, 0.25, 0.5, 0.75, 1.0)):
        yield {"weights": CURRENT["weights"], "full_scale_delta": fsd, "dead_zone": dz, "smile_veto": veto}


def choose(nr, er, sm, y, mask) -> dict:
    best = None
    for s in settings_grid():
        sig = face_signal(nr[mask], er[mask], sm[mask], s)
        auc = roc_auc_score(y[mask], sig)
        on_pain = (sig[y[mask] == 1] >= FACE_ON).mean()
        on_calm = (sig[y[mask] == 0] >= FACE_ON).mean()
        key = (round(auc, 3), round(on_pain - on_calm, 3))
        if best is None or key > best[0]:
            best = (key, s)
    return best[1]


def report(sig, y, meta) -> dict:
    out = {
        "auc": round(float(roc_auc_score(y, sig)), 3),
        "pain_face_on": round(float((sig[y == 1] >= FACE_ON).mean()), 3),
        "no_pain_face_on": round(float((sig[y == 0] >= FACE_ON).mean()), 3),
        "mean_signal_pain": round(float(sig[y == 1].mean()), 3),
        "mean_signal_no_pain": round(float(sig[y == 0].mean()), 3),
        "by_group": {},
    }
    for key in ("age", "ethnicity"):
        for g in sorted(set(meta[key])):
            m = meta[key] == g
            if len(set(y[m])) == 2:
                out["by_group"][f"{key}:{g}"] = {"pairs": int(m.sum()), "auc": round(float(roc_auc_score(y[m], sig[m])), 3)}
    return out


def main() -> None:
    meta, neutral, expr, names, dropped = load(Path(sys.argv[1]))
    y = meta["pain"]
    fold = folds_of(Path(sys.argv[2]), meta["id"])
    nr, er = raw_cues(neutral), raw_cues(expr)
    sm = smile(expr) - smile(neutral)
    print(f"{len(y)} pairs ({int(y.sum())} pain, {int((1 - y).sum())} no pain); {dropped} skipped (no face found); folds {sorted(set(fold))}")

    current = face_signal(nr, er, sm, CURRENT)
    cur = report(current, y, meta)

    # Cross-validated tuning on SynPAIN's folds.
    test_sig = np.zeros(len(y))
    picks = []
    for k in sorted(set(fold)):
        s = choose(nr, er, sm, y, fold != k)
        picks.append(s)
        test_sig[fold == k] = face_signal(nr[fold == k], er[fold == k], sm[fold == k], s)
    cv = report(test_sig, y, meta)

    # Ceiling: a plain logistic regression on all 52 blendshape rises (same folds).
    deltas = np.stack([expr[n] - neutral[n] for n in names], axis=1)
    lr_sig = np.zeros(len(y))
    for k in sorted(set(fold)):
        model = LogisticRegression(max_iter=2000, C=1.0).fit(deltas[fold != k], y[fold != k])
        lr_sig[fold == k] = model.predict_proba(deltas[fold == k])[:, 1]
    ceiling = round(float(roc_auc_score(y, lr_sig)), 3)
    top = LogisticRegression(max_iter=2000, C=1.0).fit(deltas, y)
    order = np.argsort(-np.abs(top.coef_[0]))[:8]
    strongest = [{"blendshape": names[i], "direction": "pain" if top.coef_[0][i] > 0 else "no pain"} for i in order]

    final = choose(nr, er, sm, y, np.ones(len(y), bool))
    out = {
        "source": "MediaPipe Face Landmarker (face_landmarker.task, float16) over SynPAIN Part 1 (neutral vs expression halves)",
        "face_on_means": f"face signal >= {FACE_ON} (adds at least {FACE_ON * 4.5:.2f} of 10 points)",
        "pairs": {"used": int(len(y)), "pain": int(y.sum()), "no_pain": int((1 - y).sum()), "skipped_no_face": dropped},
        "current": {**CURRENT, **cur},
        "tuned_on_unseen_folds": {**cv, "fold_picks": picks},
        "tuned_final": final,
        "ceiling_all_52_blendshapes_auc": ceiling,
        "strongest_blendshapes": strongest,
    }
    dest = Path(__file__).parent / "results" / "face.json"
    dest.parent.mkdir(exist_ok=True)
    dest.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")

    def line(name, r):
        return f"{name:<30} AUC {r['auc']:.3f}   pain faces on {r['pain_face_on']:.0%}   smiles/laughs on {r['no_pain_face_on']:.0%}"

    print(line("current settings", cur))
    print(line("tuned (unseen folds)", cv))
    print(f"ceiling, all 52 blendshapes     AUC {ceiling:.3f}")
    print("final settings:", json.dumps(final))
    print("strongest blendshapes:", ", ".join(f"{s['blendshape']} ({s['direction']})" for s in strongest))
    print("by group (tuned, unseen):", {k: v["auc"] for k, v in cv["by_group"].items()})
    print(f"wrote {dest}")


if __name__ == "__main__":
    main()
