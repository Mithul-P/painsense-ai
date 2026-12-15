import { describe, expect, it } from "vitest";
import { FaceBaseline, faceSignal, rawFaceCues } from "../src/faceScore";

const neutral = { browDownLeft: 0.3, browDownRight: 0.3, eyeSquintLeft: 0.1, eyeSquintRight: 0.1, eyeBlinkLeft: 0.05, eyeBlinkRight: 0.05 };
const grimace = {
  ...neutral,
  browDownLeft: 0.85,
  browDownRight: 0.85,
  eyeSquintLeft: 0.7,
  eyeSquintRight: 0.7,
  noseSneerLeft: 0.6,
  noseSneerRight: 0.6,
  mouthUpperUpLeft: 0.5,
  mouthUpperUpRight: 0.5,
};

function calibrated(): FaceBaseline {
  const b = new FaceBaseline();
  for (let t = 0; t <= 21_000; t += 100) b.feed(rawFaceCues(neutral), t);
  return b;
}

describe("rawFaceCues", () => {
  it("maps blendshapes to the face reason codes", () => {
    const c = rawFaceCues(grimace);
    expect(c.brow_lowering).toBeCloseTo(0.85);
    expect(c.eye_tightening).toBeCloseTo(0.7);
    expect(c.nose_wrinkle).toBeCloseTo(0.6);
    expect(c.lip_raise).toBeCloseTo(0.5);
    expect(c.mouth_open_tense).toBe(0); // jaw closed
  });

  it("mouth_open_tense needs both an open jaw and tension", () => {
    expect(rawFaceCues({ jawOpen: 0.8 }).mouth_open_tense).toBe(0);
    expect(rawFaceCues({ jawOpen: 0.8, mouthStretchLeft: 0.6, mouthStretchRight: 0.6 }).mouth_open_tense).toBeGreaterThan(0.6);
  });
});

describe("learning the relaxed face", () => {
  const face = (brow: number) => rawFaceCues({ browDownLeft: brow, browDownRight: brow });

  it("is not spoiled by a grimace while learning", () => {
    const b = new FaceBaseline();
    for (let t = 0; t <= 20_000; t += 100) b.feed(face(t < 5000 ? 0.8 : 0.1), t);
    expect(b.neutral!.brow_lowering).toBeCloseTo(0.1);
  });

  it("corrects itself when the patient was in pain at the start", () => {
    const b = new FaceBaseline();
    for (let t = 0; t <= 20_000; t += 100) b.feed(face(0.7), t);
    expect(b.feed(face(0.7), 20_100)!.brow_lowering).toBe(0); // learned the painful face
    for (let t = 20_200; t <= 100_000; t += 100) b.feed(face(0.1), t); // then it relaxes
    expect(b.feed(face(0.7), 100_100)!.brow_lowering).toBeGreaterThan(0.9);
  });
});

describe("FaceBaseline", () => {
  it("returns nothing while calibrating, then scores change from neutral", () => {
    const b = new FaceBaseline();
    expect(b.feed(rawFaceCues(neutral), 0)).toBeNull();
    const done = calibrated();
    expect(done.calibrated).toBe(true);
    const still = done.feed(rawFaceCues(neutral), 30_000)!;
    expect(faceSignal(still)).toBe(0);
    const pain = done.feed(rawFaceCues(grimace), 30_100)!;
    expect(pain.brow_lowering).toBe(1);
    expect(faceSignal(pain)).toBeGreaterThan(0.7);
  });

  it("a naturally frowning face does not score as pain", () => {
    const b = new FaceBaseline();
    for (let t = 0; t <= 21_000; t += 100) b.feed(rawFaceCues(grimace), t);
    expect(faceSignal(b.feed(rawFaceCues(grimace), 22_000)!)).toBe(0);
  });

  it("needs enough frames, not just enough time", () => {
    const b = new FaceBaseline();
    b.feed(rawFaceCues(neutral), 0);
    b.feed(rawFaceCues(neutral), 25_000);
    expect(b.calibrated).toBe(false);
  });
});
