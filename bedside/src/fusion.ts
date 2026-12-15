// Fusion: turns the three 0-1 signals into the 0-10 pain score, and picks the reason codes.
// Pure functions and one small class, so they are easy to test and later replace with a
// trained model (docs/ARCHITECTURE.md, Part 5).

import { CONFIG } from "./config";
import { ALL_REASONS, type Cues, type ReasonCode, type Signals } from "./types";
import { clamp01, mean, round, TimeWindow } from "./util";

type Weights = { face: number; body: number; sound: number };

/** Raw (unsmoothed) score: 10 x (0.45 face + 0.25 body + 0.30 sound), between 0 and 10.
 *
 *  When no face is in view (`faceVisible` false: patient turned away, face covered), the face
 *  weight is shared out between body and sound: 10 x (0.25 body + 0.30 sound) / 0.55.
 *  Otherwise body and sound could never pass 5.5, and no alert could ever fire. */
export function fuseScore(
  signals: Signals,
  weights: Weights = CONFIG.fusion.weights,
  faceVisible = true,
): number {
  const bodySound = weights.body * clamp01(signals.body) + weights.sound * clamp01(signals.sound);
  const s = faceVisible
    ? weights.face * clamp01(signals.face) + bodySound
    : bodySound / (weights.body + weights.sound || 1);
  return Math.min(10, Math.max(0, 10 * s));
}

/** Reason codes whose cue is at or above the threshold, in the contract's fixed order. */
export function pickReasons(cues: Cues, threshold: number = CONFIG.fusion.reasonThreshold): ReasonCode[] {
  return ALL_REASONS.filter((code) => (cues[code] ?? 0) >= threshold);
}

/** Averages the raw score over the last few seconds so one grimace or cough doesn't spike it. */
export class ScoreSmoother {
  private window: TimeWindow<number>;
  constructor(windowMs: number = CONFIG.fusion.smoothingWindowMs) {
    this.window = new TimeWindow(windowMs);
  }

  /** Adds a raw score at time `t` (ms) and returns the smoothed score, rounded to one decimal. */
  push(t: number, raw: number): number {
    this.window.push(t, raw);
    return this.value();
  }

  value(): number {
    return round(mean(this.window.values()), 1);
  }

  reset(): void {
    this.window.clear();
  }
}

/** Combines several cue strengths into one 0-1 signal: a weighted average pulled toward the
 *  strongest cue, so one very clear cue (a scream) counts even when the others are quiet. */
export function combineCues(values: number[], weights?: number[]): number {
  if (values.length === 0) return 0;
  const w = weights ?? values.map(() => 1);
  const total = w.reduce((a, b) => a + b, 0) || 1;
  const weighted = values.reduce((acc, v, i) => acc + clamp01(v) * w[i], 0) / total;
  const strongest = Math.max(...values.map(clamp01));
  return clamp01(0.6 * strongest + 0.4 * weighted);
}


export interface LearnedFusion {
  features: ["face", "body", "sound"];
  coefficients: number[];
  intercept: number;
  purpose: string;
  clinical_validation: false;
}
export type Availability = Record<keyof Signals, boolean>;
export function validateFusion(value: unknown): LearnedFusion | null {
  if (!value || typeof value !== "object") return null;
  const m = value as Partial<LearnedFusion>;
  if (!Array.isArray(m.features) || m.features.join(",") !== "face,body,sound" ||
      !Array.isArray(m.coefficients) || m.coefficients.length !== 3 ||
      !m.coefficients.every(v => typeof v === "number" && Number.isFinite(v)) ||
      typeof m.intercept !== "number" || !Number.isFinite(m.intercept) ||
      m.clinical_validation !== false || typeof m.purpose !== "string") return null;
  return m as LearnedFusion;
}
export function predictFusion(signals: Signals, available: Availability, model: LearnedFusion | null):
    { score: number | null; mode: "learned" | "partial" | "rule" | "unavailable" } {
  const keys = ["face", "body", "sound"] as const;
  const usable = keys.filter(k => available[k] && Number.isFinite(signals[k]));
  if (usable.length === 0) return {score:null, mode:"unavailable"};
  if (usable.length === 3 && model) {
    const z = model.intercept + keys.reduce((sum,k,i) => sum + model.coefficients[i] * clamp01(signals[k]),0);
    return {score:10/(1+Math.exp(-Math.max(-60,Math.min(60,z)))), mode:"learned"};
  }
  const weights = CONFIG.fusion.weights;
  const denom = usable.reduce((sum,k) => sum + weights[k],0);
  const value = usable.reduce((sum,k) => sum + weights[k] * clamp01(signals[k]),0) / denom;
  return {score:10*value, mode:usable.length === 3 ? "rule" : "partial"};
}
