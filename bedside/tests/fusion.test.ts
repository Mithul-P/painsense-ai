import { describe, expect, it } from "vitest";
import { FaceBaseline, faceSignal, rawFaceCues } from "../src/faceScore";
import { clearPainFace, combineCues, fuseScore, pickReasons, ScoreSmoother } from "../src/fusion";

describe("fuseScore", () => {
  it("applies 10 x (0.45 face + 0.25 body + 0.30 sound) when signs come together", () => {
    expect(fuseScore({ face: 0, body: 0, sound: 0 })).toBe(0);
    expect(fuseScore({ face: 1, body: 1, sound: 1 })).toBeCloseTo(10);
    expect(fuseScore({ face: 0.72, body: 0.35, sound: 0.8 })).toBeCloseTo(10 * (0.45 * 0.72 + 0.25 * 0.35 + 0.3 * 0.8));
  });

  it("a strong face alone passes the alert threshold, a mild one does not", () => {
    expect(fuseScore({ face: 1, body: 0, sound: 0 })).toBeCloseTo(8.5);
    expect(fuseScore({ face: 0.72, body: 0, sound: 0 })).toBeGreaterThanOrEqual(6);
    expect(fuseScore({ face: 0.5, body: 0, sound: 0 })).toBeLessThan(6);
  });

  it("strong body and sound pass the threshold even when the face is calm", () => {
    expect(fuseScore({ face: 0, body: 0.8, sound: 0.8 })).toBeGreaterThanOrEqual(6);
    expect(fuseScore({ face: 0, body: 0.4, sound: 0.5 })).toBeLessThan(6);
  });

  it("sound or movement alone never passes it: that may be the next bed, or turning over", () => {
    expect(fuseScore({ face: 0, body: 0, sound: 1 })).toBeLessThan(6);
    expect(fuseScore({ face: 0, body: 1, sound: 0 })).toBeLessThan(6);
    expect(fuseScore({ face: 0, body: 0, sound: 1 }, undefined, false)).toBeLessThan(6);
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
    expect(fuseScore({ face: 2, body: -1, sound: NaN })).toBeCloseTo(8.5);
  });
});

describe("face alone", () => {
  const relaxed = { eyeBlinkLeft: 0.05, eyeBlinkRight: 0.05, browDownLeft: 0.05, browDownRight: 0.05 };
  /** The score when the face changes from relaxed to this; still and silent unless given. */
  function scoreFor(face: Record<string, number>, body = 0, sound = 0): number {
    const baseline = new FaceBaseline();
    for (let t = 0; t <= 25_000; t += 100) baseline.feed(rawFaceCues(relaxed), t);
    const cues = baseline.feed(rawFaceCues(face), 26_000)!;
    return fuseScore({ face: faceSignal(cues), body, sound }, undefined, true, clearPainFace(cues));
  }
  const both = (names: Record<string, number>) =>
    Object.fromEntries(Object.entries(names).flatMap(([k, v]) => [[`${k}Left`, v], [`${k}Right`, v]]));

  it("a clear grimace passes the alert threshold", () => {
    expect(scoreFor(both({ browDown: 0.8, eyeSquint: 0.7, noseSneer: 0.6, mouthUpperUp: 0.5 }))).toBeGreaterThanOrEqual(6);
  });

  it("an ordinary pain face passes too, not only an extreme one", () => {
    expect(scoreFor(both({ browDown: 0.45, eyeSquint: 0.4, noseSneer: 0.08, mouthUpperUp: 0.25 }))).toBeGreaterThanOrEqual(6);
  });

  it("a small pain face is not enough alone, but is with a hand on the chest and groaning", () => {
    const small = both({ browDown: 0.3, eyeSquint: 0.25 });
    expect(scoreFor(small)).toBeLessThan(6);
    expect(scoreFor(small, 0.73, 0.8)).toBeGreaterThanOrEqual(6);
  });

  it("frowning at something does not", () => {
    expect(scoreFor(both({ browDown: 0.25, eyeSquint: 0.2 }))).toBeLessThan(4);
  });

  it("talking does not", () => {
    expect(scoreFor({ ...both({ browDown: 0.12, eyeSquint: 0.15, mouthUpperUp: 0.3, mouthLowerDown: 0.4, mouthStretch: 0.2 }), jawOpen: 0.35 })).toBeLessThan(6);
  });

  it("sleeping with closed eyes does not", () => {
    expect(scoreFor(both({ eyeBlink: 1, eyeSquint: 0.6 }))).toBeLessThan(4);
  });

  it("laughing does not", () => {
    expect(scoreFor({ ...both({ eyeSquint: 0.9, mouthUpperUp: 0.8, mouthSmile: 0.9 }), jawOpen: 0.5 })).toBeLessThan(6);
    // A hard laugh wrinkles the nose as well.
    expect(scoreFor({ ...both({ eyeSquint: 0.9, mouthUpperUp: 0.8, mouthSmile: 0.9, noseSneer: 0.3 }), jawOpen: 0.5 })).toBeLessThan(6);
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
