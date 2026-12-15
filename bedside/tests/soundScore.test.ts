import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import { fuseScore } from "../src/fusion";
import { levelled, resample, soundCues, YAMNET_NUM_CLASSES } from "../src/soundScore";

function frames(n: number, set: Record<number, number>[]): Float32Array {
  const out = new Float32Array(n * YAMNET_NUM_CLASSES);
  set.forEach((s, f) => Object.entries(s).forEach(([i, v]) => (out[f * YAMNET_NUM_CLASSES + Number(i)] = v)));
  return out;
}

describe("levelled", () => {
  const tone = (peak: number) => Float32Array.from({ length: 1600 }, (_, i) => peak * Math.sin(i / 5));
  const peakOf = (x: Float32Array) => Math.max(...x);

  it("raises a faint sound, and leaves loud sound and silence alone", () => {
    expect(peakOf(levelled(tone(0.05)))).toBeCloseTo(0.5, 1);
    expect(peakOf(levelled(tone(0.8)))).toBeCloseTo(0.8, 1);
    expect(peakOf(levelled(tone(0.001)))).toBeLessThan(0.0015);
  });
});

describe("soundCues", () => {
  it("does not count laughter as crying", () => {
    expect(soundCues(frames(1, [{ 13: 0.6, 19: 0.3 }])).signal).toBe(0);
    expect(soundCues(frames(1, [{ 13: 0.1, 19: 0.3 }])).cues.crying).toBeGreaterThan(0.5);
  });

  it("maps YAMNet classes to reason codes and takes the max", () => {
    // frame 0: Groan 0.4; frame 1: Crying 0.2, Screaming 0.1
    const { cues, signal } = soundCues(frames(2, [{ 33: 0.4 }, { 19: 0.2, 11: 0.1 }]), { ...CONFIG.sound, fullScore: 0.5 });
    expect(cues.groaning).toBeCloseTo(0.8);
    expect(cues.crying).toBeCloseTo(0.4);
    expect(cues.screaming).toBeCloseTo(0.2);
    expect(cues.heavy_breathing).toBe(0);
    expect(signal).toBeCloseTo(0.8);
  });

  it("shows breathing, gasping and wheezing, but never as a full pain sound", () => {
    for (const index of [36, 37, 39]) {
      const { cues, signal } = soundCues(frames(1, [{ [index]: 0.6 }]));
      expect(cues.heavy_breathing).toBe(1);
      expect(signal).toBeCloseTo(CONFIG.sound.breathingMax);
    }
    // A hand resting on the belly (body 0.73) and loud breathing, calm face or no face: no alert.
    const sound = soundCues(frames(1, [{ 36: 0.6 }])).signal;
    expect(fuseScore({ face: 0, body: 0.73, sound })).toBeLessThan(6);
    expect(fuseScore({ face: 0, body: 0.73, sound }, undefined, false)).toBeLessThan(6);
    // The same while asleep: closed eyes are a face signal of about 0.7.
    expect(fuseScore({ face: 0.7, body: 0.73, sound }, undefined, true, false)).toBeLessThan(6);
    // Groaning with the same hand on the belly still calls the nurse.
    expect(fuseScore({ face: 0, body: 0.73, sound: soundCues(frames(1, [{ 33: 0.6, 36: 0.6 }])).signal })).toBeGreaterThan(6);
  });

  it("ignores unrelated classes such as Speech (0) and Music (132)", () => {
    expect(soundCues(frames(1, [{ 0: 0.99, 132: 0.9 }])).signal).toBe(0);
  });
});

describe("resample", () => {
  it("48 kHz -> 16 kHz keeps a 440 Hz tone and the right length", () => {
    const input = new Float32Array(48_000).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 48_000));
    const out = resample(input, 48_000, 16_000);
    expect(out.length).toBe(16_000);
    // Each output averages input samples 3i..3i+2, so it represents the middle one (3i+1).
    for (const i of [100, 5000, 12345]) expect(out[i]).toBeCloseTo(Math.sin((2 * Math.PI * 440 * (3 * i + 1)) / 48_000), 2);
  });

  it("44.1 kHz -> 16 kHz gives the right length", () => {
    expect(resample(new Float32Array(44_100), 44_100, 16_000).length).toBe(16_000);
  });
});
