// Fusion: turns the three 0-1 signals into the 0-10 pain score, and picks the reason codes.
// Pure functions and one small class, so they are easy to test and later replace with a
// trained model (docs/ARCHITECTURE.md, Part 5).

import { CONFIG } from "./config";
import { ALL_REASONS, FACE_REASONS, type Cues, type ReasonCode, type Signals } from "./types";
import { clamp01, mean, round, TimeWindow } from "./util";

type Weights = { face: number; body: number; sound: number };

/** Raw (unsmoothed) score from 0 to 10: the highest of three readings.
 *
 *  1. All signals together: 10 x (0.45 face + 0.25 body + 0.30 sound).
 *  2. Face alone: 10 x 0.85 x face. A patient who cannot move or make a sound still counts.
 *     Only when the face clearly shows pain (`clearFace`, see clearPainFace below).
 *  3. Body and sound without the face: 10 x 0.85 x (0.25 body + 0.30 sound) / 0.55. A patient
 *     whose face is stiff (stroke, Parkinson's) still counts.
 *
 *  Sound alone stays below the alert threshold on purpose: it may be the patient in the next bed.
 *
 *  When no face is in view (`faceVisible` false: patient turned away, face covered), only body
 *  and sound are left, at full strength: 10 x (0.25 body + 0.30 sound) / 0.55. */
export function fuseScore(
  signals: Signals,
  weights: Weights = CONFIG.fusion.weights,
  faceVisible = true,
  clearFace = true,
): number {
  const face = clamp01(signals.face);
  const bodySound = weights.body * clamp01(signals.body) + weights.sound * clamp01(signals.sound);
  const withoutFace = bodySound / (weights.body + weights.sound || 1);
  if (!faceVisible) return 10 * clamp01(withoutFace);
  const alone = CONFIG.fusion.aloneFactor * Math.max(clearFace ? face : 0, withoutFace);
  return 10 * clamp01(Math.max(weights.face * face + bodySound, alone));
}

/** True when the face shows at least two signs, and one of them is lowered brows or a wrinkled
 *  nose. Closed eyes alone are sleep, and narrow eyes with a raised lip are a smile or a laugh, so
 *  neither may call a nurse without help from body or sound. */
export function clearPainFace(cues: Cues, threshold: number = CONFIG.fusion.reasonThreshold): boolean {
  const seen = FACE_REASONS.filter((code) => (cues[code] ?? 0) >= threshold);
  return seen.length >= 2 && (seen.includes("brow_lowering") || seen.includes("nose_wrinkle"));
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
