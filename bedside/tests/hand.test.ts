import { describe, expect, it } from "vitest";
import { HandRaise, handUp, POSE, type Point } from "../src/bodyScore";

/** Somebody who faces the camera, with the right wrist and elbow where the test wants them. */
function pose(wrist: [number, number], elbow: [number, number] = [0.3, 0.75], seen = 1): Point[] {
  const pts: Point[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.9, visibility: 0 }));
  const put = (i: number, x: number, y: number, visibility = 1) => (pts[i] = { x, y, visibility });
  put(POSE.nose, 0.5, 0.3);
  put(POSE.leftShoulder, 0.65, 0.55);
  put(POSE.rightShoulder, 0.35, 0.55);
  put(POSE.rightElbow, ...elbow);
  put(POSE.rightWrist, ...wrist, seen);
  return pts;
}

describe("raised hand", () => {
  it("is a hand beside or above the head", () => {
    expect(handUp(pose([0.2, 0.15], [0.25, 0.4]))).toBe(true);
    expect(handUp(pose([0.2, 0.42], [0.22, 0.7]))).toBe(true); // elbow bent, beside the face
  });
  it("is not a hand that lies down, touches the face or is out of the picture", () => {
    expect(handUp(pose([0.4, 0.8]))).toBe(false);
    expect(handUp(pose([0.46, 0.35]))).toBe(false);
    expect(handUp(pose([0.2, 0.15], [0.25, 0.4], 0.2))).toBe(false);
  });
  it("calls once after a second, and again only after the hand was down", () => {
    const hand = new HandRaise();
    const up = pose([0.2, 0.15], [0.25, 0.4]);
    const down = pose([0.4, 0.8]);
    const calls: number[] = [];
    for (let t = 0; t <= 20_000; t += 200) if (hand.feed(t < 8_000 || t >= 12_000 ? up : down, t)) calls.push(t);
    expect(calls).toEqual([1000, 13_000]);
  });
});
