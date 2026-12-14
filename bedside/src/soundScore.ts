// Maps YAMNet's 521 sound classes onto the four sound reason codes, and resamples microphone
// audio to the 16 kHz mono that YAMNet expects. Pure code, testable without a microphone.

import { CONFIG } from "./config";
import { SOUND_REASONS, type SoundReason } from "./types";
import { clamp01 } from "./util";

/**
 * YAMNet class indices, from the official class map
 * https://raw.githubusercontent.com/tensorflow/models/master/research/audioset/yamnet/yamnet_class_map.csv
 */
export const YAMNET_CLASSES: Record<SoundReason, { index: number; name: string }[]> = {
  groaning: [
    { index: 33, name: "Groan" },
    { index: 21, name: "Whimper" },
    { index: 22, name: "Wail, moan" },
  ],
  crying: [
    { index: 19, name: "Crying, sobbing" },
    { index: 20, name: "Baby cry, infant cry" },
  ],
  screaming: [
    { index: 11, name: "Screaming" },
    { index: 6, name: "Shout" },
    { index: 9, name: "Yell" },
  ],
  heavy_breathing: [
    { index: 39, name: "Gasp" },
    { index: 37, name: "Wheeze" },
    { index: 36, name: "Breathing" },
  ],
};

export const YAMNET_NUM_CLASSES = 521;

/**
 * `frameScores` is YAMNet's output for one window: one row of 521 class scores per 0.48 s frame,
 * flattened. Each class takes its highest score across the frames; each reason takes its
 * highest class; the sound signal is the highest reason.
 */
export function soundCues(frameScores: ArrayLike<number>, cfg = CONFIG.sound): { cues: Record<SoundReason, number>; signal: number } {
  const frames = Math.floor(frameScores.length / YAMNET_NUM_CLASSES);
  const cues = { groaning: 0, crying: 0, screaming: 0, heavy_breathing: 0 } as Record<SoundReason, number>;
  for (const reason of SOUND_REASONS) {
    let best = 0;
    for (const { index } of YAMNET_CLASSES[reason]) {
      for (let f = 0; f < frames; f++) best = Math.max(best, frameScores[f * YAMNET_NUM_CLASSES + index]);
    }
    cues[reason] = clamp01(best / cfg.fullScore);
  }
  return { cues, signal: Math.max(...SOUND_REASONS.map((r) => cues[r])) };
}

/**
 * Resamples mono audio from `fromRate` to `toRate` Hz. When shrinking, each output sample is the
 * average of the input samples it covers (a simple low-pass filter that prevents aliasing).
 */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input.slice();
  const ratio = fromRate / toRate;
  const outLength = Math.floor(input.length / ratio);
  const out = new Float32Array(outLength);
  if (ratio > 1) {
    for (let i = 0; i < outLength; i++) {
      const start = i * ratio;
      const end = start + ratio;
      let sum = 0;
      let count = 0;
      for (let j = Math.floor(start); j < Math.min(Math.ceil(end), input.length); j++) {
        sum += input[j];
        count++;
      }
      out[i] = count ? sum / count : 0;
    }
  } else {
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const j = Math.floor(pos);
      const f = pos - j;
      out[i] = input[j] * (1 - f) + (input[Math.min(j + 1, input.length - 1)] ?? 0) * f;
    }
  }
  return out;
}
