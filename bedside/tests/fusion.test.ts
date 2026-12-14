import { describe, expect, it } from "vitest";
import { combineCues, fuseScore, pickReasons, ScoreSmoother } from "../src/fusion";

describe("fuseScore", () => {
  it("applies 10 x (0.45 face + 0.25 body + 0.30 sound)", () => {
    expect(fuseScore({ face: 0, body: 0, sound: 0 })).toBe(0);
    expect(fuseScore({ face: 1, body: 1, sound: 1 })).toBeCloseTo(10);
    expect(fuseScore({ face: 1, body: 0, sound: 0 })).toBeCloseTo(4.5);
    expect(fuseScore({ face: 0, body: 1, sound: 0 })).toBeCloseTo(2.5);
    expect(fuseScore({ face: 0, body: 0, sound: 1 })).toBeCloseTo(3.0);
    expect(fuseScore({ face: 0.72, body: 0.35, sound: 0.8 })).toBeCloseTo(10 * (0.45 * 0.72 + 0.25 * 0.35 + 0.3 * 0.8));
  });

  it("shares the face weight between body and sound when no face is in view", () => {
    const w = { face: 0.45, body: 0.25, sound: 0.3 };
    expect(fuseScore({ face: 0, body: 1, sound: 1 }, w, false)).toBeCloseTo(10);
    expect(fuseScore({ face: 0, body: 0.5, sound: 0.8 }, w, false)).toBeCloseTo((10 * (0.25 * 0.5 + 0.3 * 0.8)) / 0.55);
    // Strong body + sound can now pass the alert threshold of 6 without a face.
    expect(fuseScore({ face: 0, body: 0.6, sound: 0.7 }, w, false)).toBeGreaterThanOrEqual(6);
    // With a face in view, a face of 0 still counts as calm.
    expect(fuseScore({ face: 0, body: 0.6, sound: 0.7 }, w, true)).toBeLessThan(6);
  });

  it("clamps out-of-range and non-finite signals", () => {
    expect(fuseScore({ face: 2, body: -1, sound: NaN })).toBeCloseTo(4.5);
  });
});

describe("pickReasons", () => {
  it("returns codes at or above the threshold in contract order", () => {
    expect(pickReasons({ groaning: 0.9, brow_lowering: 0.5, guarding: 0.39 }, 0.4)).toEqual(["brow_lowering", "groaning"]);
    expect(pickReasons({ lip_raise: 0.4 }, 0.4)).toEqual(["lip_raise"]);
    expect(pickReasons({}, 0.4)).toEqual([]);
  });
});

describe("ScoreSmoother", () => {
  it("averages over the window and rounds to one decimal", () => {
    const s = new ScoreSmoother(5000);
    expect(s.push(0, 0)).toBe(0);
    expect(s.push(1000, 10)).toBe(5);
    expect(s.push(2000, 3.33)).toBe(4.4); // (0 + 10 + 3.33) / 3 = 4.443
  });

  it("forgets samples older than the window", () => {
    const s = new ScoreSmoother(5000);
    s.push(0, 10);
    for (let t = 250; t <= 6000; t += 250) s.push(t, 2);
    expect(s.value()).toBe(2);
  });

  it("a single 1 s spike does not reach the alert threshold", () => {
    const s = new ScoreSmoother(5000);
    let peak = 0;
    for (let t = 0; t <= 10_000; t += 250) peak = Math.max(peak, s.push(t, t >= 4000 && t < 5000 ? 9 : 1));
    expect(peak).toBeLessThan(6);
  });
});

describe("combineCues", () => {
  it("is 0 for no cues and 1 when all are maxed", () => {
    expect(combineCues([])).toBe(0);
    expect(combineCues([1, 1, 1])).toBeCloseTo(1);
  });
  it("lets one strong cue count even when others are quiet", () => {
    expect(combineCues([1, 0, 0, 0])).toBeGreaterThan(0.6);
  });
});
