import type { Signals } from '../types'
import type { ReasonSource } from './reasons'

// The three pre-trained models on the bedside phone and their fusion weights.
// Must match the bedside fusion: score = 10 × (0.45 face + 0.25 body + 0.30 sound).

export interface ModelInfo {
  source: ReasonSource
  /** What the nurse sees: Face, Sound, Movement. */
  name: string
  /** The model that produces this signal. */
  model: string
  weight: number
}

export const MODELS: ModelInfo[] = [
  { source: 'face', name: 'Face', model: 'MediaPipe Face Landmarker', weight: 0.45 },
  { source: 'sound', name: 'Sound', model: 'YAMNet', weight: 0.3 },
  { source: 'body', name: 'Movement', model: 'MediaPipe Pose', weight: 0.25 },
]

/** Points (out of 10) each model adds to the fused score. With the face out of
 *  view, body and sound share the score: 10 × (0.25 body + 0.30 sound) / 0.55. */
export function contributions(signals: Signals, faceVisible = true): Record<ReasonSource, number> {
  if (!faceVisible) return { face: 0, sound: (10 * 0.3 * signals.sound) / 0.55, body: (10 * 0.25 * signals.body) / 0.55 }
  return {
    face: 10 * 0.45 * signals.face,
    sound: 10 * 0.3 * signals.sound,
    body: 10 * 0.25 * signals.body,
  }
}
