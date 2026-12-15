// Face cues from MediaPipe blendshapes, scored as change from the patient's own neutral face.
// Pure code (no camera or MediaPipe), so it can be tested with made-up blendshape values.

import { CONFIG } from "./config";
import { combineCues } from "./fusion";
import { FACE_REASONS, type Cues, type FaceReason } from "./types";
import { clamp01 } from "./util";

/** Blendshape name -> score (0-1), e.g. { browDownLeft: 0.4, ... }. */
export type Blendshapes = Record<string, number>;

const avg = (b: Blendshapes, ...names: string[]): number =>
  names.reduce((acc, n) => acc + (b[n] ?? 0), 0) / names.length;

/**
 * Raw strength of each pain-related facial movement in one frame, before the baseline.
 * These follow the facial "action units" used in clinical pain scales (PSPI / PAINAD):
 * brow lowering (AU4), eye tightening (AU6/7, AU43), nose wrinkle (AU9), upper-lip raise (AU10),
 * and an open, stretched mouth (AU25-27 with AU20).
 */
export function rawFaceCues(b: Blendshapes): Record<FaceReason, number> {
  const squint = avg(b, "eyeSquintLeft", "eyeSquintRight");
  const blink = avg(b, "eyeBlinkLeft", "eyeBlinkRight");
  const tense = Math.max(avg(b, "browDownLeft", "browDownRight"), avg(b, "noseSneerLeft", "noseSneerRight"), avg(b, "cheekSquintLeft", "cheekSquintRight"));
  const smile = clamp01(avg(b, "mouthSmileLeft", "mouthSmileRight"));
  const jawOpen = b["jawOpen"] ?? 0;
  const tension = Math.max(
    avg(b, "mouthStretchLeft", "mouthStretchRight"),
    avg(b, "mouthLowerDownLeft", "mouthLowerDownRight"),
    avg(b, "mouthUpperUpLeft", "mouthUpperUpRight"),
  );
  return {
    brow_lowering: avg(b, "browDownLeft", "browDownRight"),
    // Squinting, or eyes squeezed shut. Closed eyes count only as far as the rest of the face is
    // tense too: soft closed eyes are sleep or a blink, not pain.
    eye_tightening: Math.max(squint, 0.6 * blink * clamp01(tense / 0.4)),
    // A broad smile or a laugh wrinkles the nose too, so the more smile, the less this counts.
    nose_wrinkle: avg(b, "noseSneerLeft", "noseSneerRight") * (1 - smile),
    lip_raise: avg(b, "mouthUpperUpLeft", "mouthUpperUpRight"),
    // Geometric mean: only high when the mouth is open AND tense (not when just talking or yawning).
    mouth_open_tense: Math.sqrt(clamp01(jawOpen) * clamp01(tension)),
  };
}

/** What an ordinary face is doing, in plain words, or "" for a relaxed one. Shown when there is no sign of pain. */
export function expression(b: Blendshapes): string {
  const jaw = b["jawOpen"] ?? 0;
  if (avg(b, "mouthSmileLeft", "mouthSmileRight") >= 0.45) return jaw >= 0.25 ? "Laughing" : "Smiling";
  if (jaw >= 0.55) return "Mouth wide open, like a yawn";
  if (avg(b, "eyeBlinkLeft", "eyeBlinkRight") >= 0.6) return "Eyes closed, face relaxed";
  if (((b["browInnerUp"] ?? 0) + avg(b, "browOuterUpLeft", "browOuterUpRight")) / 2 >= 0.4) return "Eyebrows raised";
  if (jaw >= 0.15) return "Mouth a little open";
  return "";
}

/** True when the head is turned so far to the side that the face cannot be read: the nose (point 1)
 *  is then close to one edge of the face (points 234 and 454). */
export function turnedAway(points: readonly { x: number }[], limit: number = CONFIG.face.turnedShare): boolean {
  const width = (points[454]?.x ?? 0) - (points[234]?.x ?? 0);
  if (!width) return false;
  const nose = (points[1].x - points[234].x) / width;
  return nose < limit || nose > 1 - limit;
}

type FaceConfig = typeof CONFIG.face;

/**
 * Learns the patient's neutral face during the first ~20 s, then scores each cue as the rise
 * above that neutral value. Some faces look "frowning" at rest; this stops them from scoring
 * as pain all the time.
 */
export class FaceBaseline {
  private samples: Record<FaceReason, number>[] = [];
  private lastAt = 0;
  private firstFrameAt: number | null = null;
  private baseline: Record<FaceReason, number> | null = null;
  /** The highest rise above neutral seen for each cue, for checking the limits on real faces. */
  readonly highestRise = zeroCues();

  constructor(private cfg: FaceConfig = CONFIG.face) {}

  get calibrated(): boolean {
    return this.baseline !== null;
  }

  /** 0-1 progress of calibration. */
  progress(now: number): number {
    if (this.baseline) return 1;
    if (this.firstFrameAt === null) return 0;
    const byTime = (now - this.firstFrameAt) / this.cfg.calibrationMs;
    const byFrames = this.samples.length / this.cfg.calibrationMinFrames;
    return clamp01(Math.min(byTime, byFrames));
  }

  get neutral(): Readonly<Record<FaceReason, number>> | null {
    return this.baseline;
  }

  /**
   * Feed one frame's raw cues. During calibration this returns null; afterwards it returns
   * each cue as 0-1 strength above neutral.
   */
  feed(raw: Record<FaceReason, number>, t: number): Record<FaceReason, number> | null {
    if (!this.baseline) {
      if (this.firstFrameAt === null) this.firstFrameAt = t;
      this.samples.push({ ...raw });
      this.lastAt = t;
      if (t - this.firstFrameAt >= this.cfg.calibrationMs && this.samples.length >= this.cfg.calibrationMinFrames) {
        // The middle value, not the average: blinks or a short grimace while learning do not count.
        const base = zeroCues();
        for (const k of FACE_REASONS) base[k] = median(this.samples.map((s) => s[k]));
        this.baseline = base;
        this.samples = [];
      }
      return null;
    }
    const share = clamp01((t - this.lastAt) / this.cfg.relaxMs);
    this.lastAt = t;
    for (const k of FACE_REASONS) {
      if (raw[k] < this.baseline[k]) this.baseline[k] += (raw[k] - this.baseline[k]) * share;
    }
    const out = zeroCues();
    for (const k of FACE_REASONS) {
      const rise = raw[k] - this.baseline[k];
      this.highestRise[k] = Math.max(this.highestRise[k], rise);
      out[k] = clamp01((rise - this.cfg.deadZone[k]) / this.cfg.fullScaleDelta[k]);
    }
    return out;
  }

  reset(): void {
    this.samples = [];
    this.firstFrameAt = null;
    this.baseline = null;
    Object.assign(this.highestRise, zeroCues());
  }
}

/** The face signal (0-1) from the calibrated cues. */
export function faceSignal(cues: Cues, cfg: FaceConfig = CONFIG.face): number {
  const values = FACE_REASONS.map((k) => cues[k] ?? 0);
  const weights = FACE_REASONS.map((k) => cfg.cueWeights[k]);
  return combineCues(values, weights);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function zeroCues(): Record<FaceReason, number> {
  return { brow_lowering: 0, eye_tightening: 0, nose_wrinkle: 0, lip_raise: 0, mouth_open_tense: 0 };
}
