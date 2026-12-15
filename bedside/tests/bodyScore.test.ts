import { describe, expect, it } from "vitest";
import { BodyAnalyzer, POSE, type Point } from "../src/bodyScore";

/** A synthetic seated pose, shoulders 0.2 apart, shifted by (dx, dy). Wrists rest on the lap. */
function pose(dx = 0, dy = 0, wrist?: Point): Point[] {
  const pts: Point[] = Array.from({ length: 33 }, () => ({ x: 0.5 + dx, y: 0.5 + dy, visibility: 0.2 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x + dx, y: y + dy, visibility: 0.99 });
  set(POSE.nose, 0.5, 0.25);
  set(POSE.leftShoulder, 0.6, 0.4);
  set(POSE.rightShoulder, 0.4, 0.4);
  set(POSE.leftElbow, 0.65, 0.55);
  set(POSE.rightElbow, 0.35, 0.55);
  set(POSE.leftWrist, 0.75, 0.8);
  set(POSE.rightWrist, 0.25, 0.8);
  set(POSE.leftHip, 0.57, 0.75);
  set(POSE.rightHip, 0.43, 0.75);
  if (wrist) pts[POSE.rightWrist] = { ...wrist, visibility: 0.99 };
  return pts;
}

const FRAME = 1000 / 15;

describe("BodyAnalyzer", () => {
  it("a still patient scores ~0", () => {
    const b = new BodyAnalyzer();
    let t = 0;
    for (; t < 7000; t += FRAME) b.feed(pose(), t);
    const c = b.cues(t);
    expect(c.restlessness).toBe(0);
    expect(c.rocking).toBe(0);
    expect(c.guarding).toBe(0);
  });

  it("random flailing reads as restlessness", () => {
    const b = new BodyAnalyzer();
    let t = 0;
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
    for (; t < 4000; t += FRAME) b.feed(pose(rand() * 0.08, rand() * 0.08), t);
    expect(b.cues(t).restlessness).toBeGreaterThan(0.5);
  });

  it("slow side-to-side swaying at ~0.7 Hz reads as rocking", () => {
    const b = new BodyAnalyzer();
    let t = 0;
    for (; t < 7000; t += FRAME) b.feed(pose(0.04 * Math.sin(2 * Math.PI * 0.7 * (t / 1000))), t);
    const c = b.cues(t);
    expect(c.rocking).toBeGreaterThan(0.6);
  });

  it("a hand held still on the belly reads as guarding", () => {
    const b = new BodyAnalyzer();
    let t = 0;
    for (; t < 4000; t += FRAME) b.feed(pose(0, 0, { x: 0.5, y: 0.58 }), t);
    expect(b.cues(t).guarding).toBeGreaterThan(0.9);
    expect(b.signal(t)).toBeGreaterThan(0.5);
  });
});

describe("a patient lying still", () => {
  it("is not restless when the landmarks shake a little", () => {
    const b = new BodyAnalyzer();
    let seed = 1;
    const shake = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.008;
    for (let t = 0; t <= 4000; t += 66) {
      b.feed(Array.from({ length: 33 }, (_, i) => ({ x: (i % 2 ? 0.62 : 0.38) + shake(), y: 0.3 + i * 0.015 + shake(), visibility: 1 })), t);
    }
    expect(b.cues(4000).restlessness).toBeLessThan(0.05);
  });
});
