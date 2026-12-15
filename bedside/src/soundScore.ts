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
    { index: 34, name: "Grunt" },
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
    { index: 40, name: "Pant" },
  ],
};

export const YAMNET_NUM_CLASSES = 521;

/** Laughter, Baby laughter, Giggle, Snicker, Belly laugh, Chuckle. Laughing sounds a lot like
 *  sobbing to YAMNet, so when laughter is the stronger of the two it is not counted as pain. */
const LAUGHTER = [13, 14, 15, 16, 17, 18];

/** Ordinary sounds worth naming on the screen. They never count as pain. */
const ORDINARY: [name: string, indices: number[]][] = [
  ["Talking", [0, 1, 2, 3]],
  ["Laughing", LAUGHTER],
  ["Snoring", [38]],
  ["Coughing", [42]],
  ["Sneezing", [44]],
  ["Music", [132]],
];

/** The clearest ordinary sound in one window, or "" when there is none. */
export function heardNow(frameScores: ArrayLike<number>, threshold = 0.3): string {
  let best = "";
  let top = threshold;
  for (const [name, indices] of ORDINARY) {
    for (let f = 0; f < frameScores.length; f += YAMNET_NUM_CLASSES) {
      for (const i of indices) if (frameScores[f + i] > top) [best, top] = [name, frameScores[f + i]];
    }
  }
  return best;
}

/**
 * Raises quiet audio to a normal level. YAMNet misses faint sounds, and a groan heard by a phone
 * one metre away is faint. Near-silence is left alone so that room noise is not blown up.
 */
export function levelled(samples: Float32Array, cfg = CONFIG.sound): Float32Array {
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  if (peak < cfg.silencePeak || peak >= cfg.targetPeak) return samples;
  const gain = Math.min(cfg.maxGain, cfg.targetPeak / peak);
  return samples.map((v) => v * gain);
}

/**
 * `frameScores` is YAMNet's output for one window: one row of 521 class scores per 0.48 s frame,
 * flattened. Each class takes its highest score across the frames; each reason takes its
 * highest class; the sound signal is the highest reason. Heavy breathing is still shown as a sign,
 * but adds only part of the signal: yawns and sighs sound the same.
 */
export function soundCues(frameScores: ArrayLike<number>, cfg = CONFIG.sound): { cues: Record<SoundReason, number>; signal: number } {
  const frames = Math.floor(frameScores.length / YAMNET_NUM_CLASSES);
  const cues = { groaning: 0, crying: 0, screaming: 0, heavy_breathing: 0 } as Record<SoundReason, number>;
  const highest = (indices: number[]) => {
    let best = 0;
    for (const index of indices) {
      for (let f = 0; f < frames; f++) best = Math.max(best, frameScores[f * YAMNET_NUM_CLASSES + index]);
    }
    return best;
  };
  const laughter = highest(LAUGHTER);
  for (const reason of SOUND_REASONS) {
    const best = highest(YAMNET_CLASSES[reason].map((c) => c.index));
    cues[reason] = laughter > best ? 0 : clamp01(best / cfg.fullScore);
  }
  const counts = (r: SoundReason) => (r === "heavy_breathing" ? Math.min(cues[r], cfg.breathingMax) : cues[r]);
  return { cues, signal: Math.max(...SOUND_REASONS.map(counts)) };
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
