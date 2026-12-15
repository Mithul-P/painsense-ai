"""Sound check, part 2: how well the bedside's sound cues separate pain sounds
from everyday ward sounds, and which small changes make them better.

Input: the per-clip YAMNet scores written by bedside/scripts/eval-sound.ts.
Output: research/results/sound.json and a printed summary.

    python research/analyze_sound.py <sound-scores.csv>

Groups
  should react : VIVAE pain (moderate, strong, peak), NVV moaning, crying, screaming
  should stay calm: VIVAE pleasure, achievement, surprise; NVV coughing, sneezing,
                 throat-clearing, yawning, laughing, sighing, nose-blowing, lip and
                 tongue sounds, teeth sounds
  reported only: VIVAE low-intensity pain, fear, anger; NVV panting (distress or
                 effort, where a nurse checking is not a false alarm)

The bedside turns YAMNet scores into a sound signal like this (bedside/src/soundScore.ts):
each cue takes its highest class score, divided by `fullScore` and capped at 1, and the
signal is the strongest cue. "Sound on" below means signal >= 0.5, i.e. the sound adds at
least 1.5 of the 10 points.

Tuning is checked with grouped cross-validation: clips from one speaker are never in both
the tuning part and the test part, so the reported numbers are for unseen voices.
"""

from __future__ import annotations

import csv
import itertools
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold

# Same mapping as bedside/src/soundScore.ts (YAMNet class index -> cue).
CUES = {
    "groaning": {33: "Groan", 21: "Whimper", 22: "Wail, moan"},
    "crying": {19: "Crying, sobbing", 20: "Baby cry, infant cry"},
    "screaming": {11: "Screaming", 6: "Shout", 9: "Yell"},
    "heavy_breathing": {39: "Gasp", 37: "Wheeze", 36: "Breathing"},
}
CLASS_NAME = {i: n for c in CUES.values() for i, n in c.items()}
CURRENT_FULL_SCORE = 0.5
SOUND_ON = 0.5

REACT = {("vivae", "pain", i) for i in ("moderate", "strong", "peak")} | {("nvv", c, "") for c in ("moaning", "crying", "screaming")}
CALM_VIVAE = {"pleasure", "achievement", "surprise"}
CALM_NVV = {
    "coughing", "sneezing", "throat-clearing", "yawning", "laughing", "sighing", "nose-blowing",
    "lip-popping", "lip-smacking", "tongue-clicking", "teeth-chattering", "teeth-grinding",
}


def load(path: Path):
    with path.open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    groups, labels, speakers, names, scores = [], [], [], [], {i: [] for i in CLASS_NAME}
    for r in rows:
        key = (r["dataset"], r["label"], r["intensity"])
        if key in REACT:
            g = 1
        elif (r["dataset"] == "vivae" and r["label"] in CALM_VIVAE) or (r["dataset"] == "nvv" and r["label"] in CALM_NVV):
            g = 0
        else:
            g = -1
        groups.append(g)
        labels.append(f'{r["dataset"]}:{r["label"]}' + (f':{r["intensity"]}' if r["intensity"] else ""))
        speaker = r["file"].split("_")[0]
        speakers.append(f'{r["dataset"]}:{speaker}')
        names.append(r["file"])
        for i in CLASS_NAME:
            scores[i].append(float(r[f"c{i}"]))
    return (
        np.array(groups),
        np.array(labels),
        np.array(speakers),
        {i: np.array(v) for i, v in scores.items()},
    )


def signal(scores, classes: set[int], full_score: float) -> np.ndarray:
    """The bedside sound signal for every clip, using only `classes`."""
    per_cue = []
    for mapping in CUES.values():
        use = [i for i in mapping if i in classes]
        if not use:
            continue
        best = np.max(np.stack([scores[i] for i in use]), axis=0)
        per_cue.append(np.clip(best / full_score, 0, 1))
    return np.max(np.stack(per_cue), axis=0)


def rates(sig: np.ndarray, g: np.ndarray) -> tuple[float, float]:
    """Share of should-react clips with sound on, and share of should-stay-calm clips with sound on."""
    on = sig >= SOUND_ON
    return float(on[g == 1].mean()), float(on[g == 0].mean())


def choose(scores, g, mask) -> tuple[set[int], float]:
    """Best mapping on the tuning clips: drop at most two classes, then pick fullScore
    to maximise (react rate - calm rate)."""
    all_classes = set(CLASS_NAME)
    best = None
    for k in (0, 1, 2):
        for drop in itertools.combinations(sorted(all_classes), k):
            classes = all_classes - set(drop)
            if not any(set(m) & classes for m in CUES.values()):
                continue
            for fs in (0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8):
                s = signal(scores, classes, fs)[mask]
                hit, false = rates(s, g[mask])
                gain = hit - false
                # Prefer fewer dropped classes and the current fullScore when the gain ties.
                key = (round(gain, 3), -k, -abs(fs - CURRENT_FULL_SCORE))
                if best is None or key > best[0]:
                    best = (key, classes, fs)
    return best[1], best[2]


def summary(sig, g, labels) -> dict:
    keep = g >= 0
    hit, false = rates(sig, g)
    per_label = {}
    for lab in sorted(set(labels)):
        m = labels == lab
        per_label[lab] = {"clips": int(m.sum()), "sound_on": round(float((sig[m] >= SOUND_ON).mean()), 3), "mean_signal": round(float(sig[m].mean()), 3)}
    return {
        "auc": round(float(roc_auc_score(g[keep], sig[keep])), 3),
        "react_sound_on": round(hit, 3),
        "calm_sound_on": round(false, 3),
        "per_label": per_label,
    }


def main() -> None:
    src = Path(sys.argv[1])
    g, labels, speakers, scores = load(src)
    keep = g >= 0
    print(f"{len(g)} clips: {int((g == 1).sum())} should react, {int((g == 0).sum())} should stay calm, {int((g == -1).sum())} reported only")

    current = signal(scores, set(CLASS_NAME), CURRENT_FULL_SCORE)
    cur = summary(current, g, labels)

    # Grouped cross-validation of the tuning procedure (unseen speakers in each test fold).
    folds = GroupKFold(n_splits=5)
    test_sig = np.zeros(len(g))
    picks = []
    idx = np.where(keep)[0]
    for tr, te in folds.split(idx, g[idx], speakers[idx]):
        tr_mask = np.zeros(len(g), bool)
        tr_mask[idx[tr]] = True
        classes, fs = choose(scores, g, tr_mask)
        picks.append({"dropped": sorted(CLASS_NAME[i] for i in set(CLASS_NAME) - classes), "full_score": fs})
        test_sig[idx[te]] = signal(scores, classes, fs)[idx[te]]
    hit, false = rates(test_sig[keep], g[keep])
    cv = {"react_sound_on": round(hit, 3), "calm_sound_on": round(false, 3), "fold_picks": picks}

    # Final choice on all clips (what would go into the bedside config).
    classes, fs = choose(scores, g, keep)
    tuned = signal(scores, classes, fs)
    tun = summary(tuned, g, labels)

    per_class = {
        CLASS_NAME[i]: {
            "auc": round(float(roc_auc_score(g[keep], scores[i][keep])), 3),
            "calm_mean": round(float(scores[i][g == 0].mean()), 3),
            "react_mean": round(float(scores[i][g == 1].mean()), 3),
        }
        for i in sorted(CLASS_NAME)
    }

    out = {
        "source": "bedside YAMNet (TF.js, tfhub google/yamnet/tfjs/1) over VIVAE full_set and the Deeply NonverbalVocalization sample",
        "sound_on_means": f"sound signal >= {SOUND_ON} (adds at least {SOUND_ON * 3:.1f} of 10 points)",
        "clips": {"total": len(g), "should_react": int((g == 1).sum()), "should_stay_calm": int((g == 0).sum()), "reported_only": int((g == -1).sum())},
        "current": {"full_score": CURRENT_FULL_SCORE, **cur},
        "tuned": {"dropped_classes": sorted(CLASS_NAME[i] for i in set(CLASS_NAME) - classes), "full_score": fs, **tun},
        "tuned_on_unseen_speakers": cv,
        "per_class": per_class,
    }
    dest = Path(__file__).parent / "results" / "sound.json"
    dest.parent.mkdir(exist_ok=True)
    dest.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")

    def line(name, s):
        return f"{name:<28} AUC {s['auc']:.3f}   pain sounds on {s['react_sound_on']:.0%}   everyday sounds on {s['calm_sound_on']:.0%}"

    print(line("current mapping", cur))
    print(line("tuned mapping", tun))
    print(f"{'tuned, unseen speakers':<28}            pain sounds on {cv['react_sound_on']:.0%}   everyday sounds on {cv['calm_sound_on']:.0%}")
    print("tuned: drop", out["tuned"]["dropped_classes"] or "nothing", "| fullScore", fs)
    print("\nper label (tuned): sound on / mean signal")
    for lab, v in tun["per_label"].items():
        print(f"  {lab:<34} {v['clips']:>4}  {v['sound_on']:>5.0%}  {v['mean_signal']:.2f}")
    print(f"\nwrote {dest}")


if __name__ == "__main__":
    main()
