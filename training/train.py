"""Train an experimental three-signal volunteer-cue classifier, not a clinical pain detector."""
import argparse
import csv
import json
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, balanced_accuracy_score, confusion_matrix, precision_score, recall_score, f1_score
from sklearn.model_selection import GroupShuffleSplit

FEATURES = ("face", "body", "sound")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("csv_file", type=Path)
    p.add_argument("--output", type=Path, default=Path("training/output"))
    args = p.parse_args()
    x, y, groups = [], [], []
    with args.csv_file.open(newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            code = row["participant"].strip()
            values = [float(row[k]) for k in FEATURES]
            label = int(row["label"])
            if not code.startswith("V-") or len(code) > 26 or label not in (0, 1) or not all(np.isfinite(v) and 0 <= v <= 1 for v in values):
                raise ValueError("Invalid anonymized participant, label or normalized feature.")
            x.append(values); y.append(label); groups.append(code)
    if len(x) < 30 or len(set(groups)) < 5:
        raise ValueError("Collect at least 30 observations across 5 distinct consenting volunteers; more is better.")
    x, y, groups = np.asarray(x), np.asarray(y), np.asarray(groups)
    split = None
    # Use participant-level splitting, never a random row split. Pick only by
    # presence of both classes, never by performance on the held-out set.
    for tr, te in GroupShuffleSplit(n_splits=50, test_size=.3, random_state=42).split(x, y, groups):
        if len(set(y[tr])) == 2 and len(set(y[te])) == 2:
            split = tr, te
            break
    if split is None:
        raise ValueError("Need both neutral and acted-distress examples from more volunteers in both partitions.")
    tr, te = split
    model = LogisticRegression(class_weight="balanced", max_iter=1000, random_state=42)
    model.fit(x[tr], y[tr])
    learned = model.predict(x[te])
    baseline = (x[te] @ np.array([.45, .25, .30]) >= .6).astype(int)

    def metrics(pred):
        return {"accuracy": float(accuracy_score(y[te], pred)),
                "balanced_accuracy": float(balanced_accuracy_score(y[te], pred)),
                "precision": float(precision_score(y[te], pred, zero_division=0)),
                "recall": float(recall_score(y[te], pred, zero_division=0)),
                "f1": float(f1_score(y[te], pred, zero_division=0)),
                "confusion_matrix": confusion_matrix(y[te], pred, labels=[0, 1]).tolist()}

    report = {"data": "consenting volunteer acted-cue observations; not patient pain labels",
              "train_rows": len(tr), "test_rows": len(te),
              "train_participants": len(set(groups[tr])), "test_participants": len(set(groups[te])),
              "clinical_validation": False, "learned": metrics(learned), "heuristic": metrics(baseline)}
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "report.json").write_text(json.dumps(report, indent=2))
    (args.output / "model.json").write_text(json.dumps({"features": FEATURES, "coefficients": model.coef_[0].tolist(),
        "intercept": float(model.intercept_[0]), "clinical_validation": False, "purpose": "volunteer_research"}, indent=2))
    # Export only de-identified numeric training inputs, without participant codes.
    # Keep the held-out test rows separate; never upload them as training data.
    for name, indexes in (("adaption_train.jsonl", tr), ("heldout.jsonl", te)):
        with (args.output / name).open("w", encoding="utf-8") as out:
            for i in indexes:
                signals = dict(zip(FEATURES, x[i].tolist()))
                prompt = "Classify this synthetic/acted volunteer cue observation, not clinical pain: " + json.dumps(signals)
                completion = "acted_distress_cue" if y[i] else "neutral_observation"
                out.write(json.dumps({"prompt": prompt, "completion": completion}) + "\n")
    print(json.dumps(report, indent=2))
    print("Experimental volunteer model saved. Review held-out results before explicitly setting FUSION_MODEL_PATH to its absolute path in backend/.env. Not clinical validation.")


if __name__ == "__main__":
    main()
