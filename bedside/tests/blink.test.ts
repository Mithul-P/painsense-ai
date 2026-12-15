import { describe, expect, it } from "vitest";
import { BlinkCounter, decideConfirmation } from "../src/blink";
import { CONFIG } from "../src/config";

const FRAME_MS = 1000 / 30;

/** Synthetic 30 fps eyeBlink sequence: eyes open except during the given closures [startMs, durationMs]. */
function sequence(totalMs: number, closures: [number, number][], closedLevel = 0.8, openLevel = 0.05) {
  const frames: { t: number; l: number; r: number }[] = [];
  for (let t = 0; t <= totalMs; t += FRAME_MS) {
    const closed = closures.some(([s, d]) => t >= s && t < s + d);
    const v = closed ? closedLevel : openLevel;
    frames.push({ t, l: v, r: v });
  }
  return frames;
}

function count(frames: { t: number; l: number; r: number }[]) {
  const c = new BlinkCounter();
  for (const f of frames) c.feed(f.l, f.r, f.t);
  return c;
}

describe("BlinkCounter", () => {
  it("ignores normal quick blinks (~0.1 s)", () => {
    expect(count(sequence(5000, [[1000, 100], [3000, 120]])).count).toBe(0);
  });

  it("counts deliberate blinks (eyes closed >= 0.2 s)", () => {
    expect(count(sequence(5000, [[1000, 400], [2500, 300]])).count).toBe(2);
  });

  it("a long close is not a blink", () => {
    expect(count(sequence(8000, [[1000, 4000]])).count).toBe(0);
  });

  it("needs both eyes closed (a one-eye wink does not count)", () => {
    const frames = sequence(3000, [[1000, 400]]).map((f) => ({ ...f, r: 0.05 }));
    expect(count(frames).count).toBe(0);
  });

  it("does not double count when the score flickers around the threshold", () => {
    const frames = sequence(3000, [[1000, 500]]).map((f, i) =>
      f.l > 0.5 && i % 3 === 0 ? { ...f, l: 0.45, r: 0.45 } : f,
    );
    expect(count(frames).count).toBe(1);
  });
});

describe("decideConfirmation", () => {
  const start = 10_000;
  it("two deliberate blinks within 8 s -> yes", () => {
    const c = count(sequence(20_000, [[11_000, 300], [14_000, 300]]));
    expect(decideConfirmation(c, start)).toBe("yes");
  });

  it("one blink -> no_response", () => {
    const c = count(sequence(20_000, [[11_000, 300]]));
    expect(decideConfirmation(c, start)).toBe("no_response");
  });

  it("two quick blinks right after each other -> yes, also with a slow camera", () => {
    for (const step of [33, 66, 100]) {
      const c = new BlinkCounter();
      for (let t = 0; t <= 16_000; t += step) {
        const v = [[12_000, 140], [12_600, 140]].some(([s, d]) => t >= s && t < s + d) ? 0.8 : 0.05;
        c.feed(v, v, t);
      }
      expect(decideConfirmation(c, start), `${step} ms per picture`).toBe("yes");
    }
  });

  it("works for eyes that score high when open, and for weak blinks", () => {
    expect(decideConfirmation(count(sequence(20_000, [[11_000, 300], [12_000, 300]], 0.75, 0.4)), start)).toBe("yes");
    expect(decideConfirmation(count(sequence(20_000, [[11_000, 300], [12_000, 300]], 0.38, 0.05)), start)).toBe("yes");
  });

  it("ordinary single blinks every few seconds are not a yes", () => {
    expect(decideConfirmation(count(sequence(20_000, [[10_500, 130], [13_000, 130], [16_000, 130]])), start)).toBe("no_response");
  });

  it("second blink after the 8 s window -> no_response", () => {
    const c = count(sequence(25_000, [[11_000, 300], [start + CONFIG.blink.listenMs + 1000, 300]]));
    expect(decideConfirmation(c, start)).toBe("no_response");
  });

  it("blinks before listening started do not count", () => {
    const c = count(sequence(20_000, [[5_000, 300], [7_000, 300], [12_000, 300]]));
    expect(decideConfirmation(c, start)).toBe("no_response");
  });

  it("eyes closed for about two seconds, then open -> no", () => {
    for (const ms of [1600, 2000, 3500]) {
      expect(decideConfirmation(count(sequence(20_000, [[11_000, ms]])), start)).toBe("no");
    }
  });

  it("eyes that stay closed are not an answer", () => {
    expect(decideConfirmation(count(sequence(17_900, [[11_000, 30_000]])), start)).toBe("no_response");
    expect(decideConfirmation(count(sequence(20_000, [[10_500, 6000]])), start)).toBe("no_response");
  });

  it("eyes squeezed shut in pain are not a no", () => {
    const c = new BlinkCounter();
    for (const f of sequence(20_000, [[11_000, 2000]])) c.feed(f.l, f.r, f.t, f.l > 0.5 ? 0.8 : 0.1);
    expect(decideConfirmation(c, start)).toBe("no_response");
  });

  it("yes wins when both were seen", () => {
    expect(decideConfirmation(count(sequence(20_000, [[10_500, 1800], [13_500, 300], [14_500, 300]])), start)).toBe("yes");
  });
});
