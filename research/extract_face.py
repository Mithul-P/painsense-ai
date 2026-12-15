"""Face check, part 1: MediaPipe face blendshapes for every SynPAIN image.

Each SynPAIN image holds two portraits of the same (synthetic) person side by
side: neutral on the left, the expression on the right (pain, or a smile or laugh
for "NoPain"). We run the same Face Landmarker model the bedside phone uses on
each half and save the 52 blendshape scores. Only numbers are written.

    python research/extract_face.py <Images folder> <face_landmarker.task> <output csv>

SynPAIN: Taati et al., 2025, University of Toronto, CC BY-NC 4.0.
https://doi.org/10.5683/SP3/WCXMAP
"""

from __future__ import annotations

import csv
import re
import sys
from pathlib import Path

import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions, vision
from PIL import Image

NAME = re.compile(r"^(\d{10})_(Pain|NoPain)_(man|woman)_(Young|Old)\.jpg$", re.IGNORECASE)
ETHNICITY = {"0": "Black", "1": "South Asian", "2": "Middle Eastern", "3": "Caucasian", "4": "East Asian"}


def main() -> None:
    images, model, out = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
    options = vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=model),
        running_mode=vision.RunningMode.IMAGE,
        output_face_blendshapes=True,
        num_faces=1,
    )
    files = sorted(p for p in images.iterdir() if NAME.match(p.name))
    names: list[str] | None = None
    rows = []
    missed = 0
    with vision.FaceLandmarker.create_from_options(options) as landmarker:
        for n, path in enumerate(files, 1):
            m = NAME.match(path.name)
            image_id, expression, gender, age = m.groups()
            img = Image.open(path).convert("RGB")
            w, h = img.size
            halves = {"neutral": img.crop((0, 0, w // 2, h)), "expression": img.crop((w - w // 2, 0, w, h))}
            for side, half in halves.items():
                result = landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(half))))
                found = bool(result.face_blendshapes)
                if found and names is None:
                    names = [c.category_name for c in result.face_blendshapes[0]]
                scores = [c.score for c in result.face_blendshapes[0]] if found else []
                missed += not found
                rows.append(
                    {
                        "id": image_id,
                        "pain": int(expression.lower() == "pain"),
                        "gender": gender.lower(),
                        "age": age.lower(),
                        "ethnicity": ETHNICITY.get(image_id[4], "?"),
                        "side": side,
                        "found": int(found),
                        "scores": scores,
                    }
                )
            if n % 200 == 0:
                print(f"{n}/{len(files)} images, {missed} halves without a face", flush=True)

    assert names is not None, "no face found in any image"
    with out.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["id", "pain", "gender", "age", "ethnicity", "side", "found", *names])
        for r in rows:
            vals = [f"{s:.5f}" for s in r["scores"]] if r["found"] else [""] * len(names)
            writer.writerow([r["id"], r["pain"], r["gender"], r["age"], r["ethnicity"], r["side"], r["found"], *vals])
    print(f"{len(files)} images, {missed} halves without a face; wrote {out}")


if __name__ == "__main__":
    main()
