import { describe, expect, it } from "vitest";
import { AlertRule } from "../src/alertRule";
import { ScoreSmoother } from "../src/fusion";

/** The alert as the phone runs it: 4 readings a second, averaged, with the real limits. */
function firedAt(rawAt: (t: number) => number, untilMs: number): number[] {
  const rule = new AlertRule();
  const smoother = new ScoreSmoother();
  const fired: number[] = [];
  for (let t = 0; t <= untilMs; t += 250) if (rule.update(smoother.push(t, rawAt(t)), t).fired) fired.push(t);
  return fired;
}

describe("the alert with the real limits", () => {
  it("fires within a second of the score reaching 5.5", () => {
    const rule = new AlertRule();
    const at: number[] = [];
    for (let t = 0; t <= 3000; t += 250) if (rule.update(t < 1000 ? 5.4 : 5.5, t).fired) at.push(t);
    expect(at).toEqual([1500]);
  });

  it("fires a few seconds after a strong grimace starts", () => {
    const [first] = firedAt((t) => (t < 10_000 ? 1 : 7), 20_000);
    expect(first).toBeGreaterThan(10_000);
    expect(first).toBeLessThanOrEqual(14_000);
  });

  it("stays quiet for one second of a high score, and below 5.5", () => {
    expect(firedAt((t) => (t >= 10_000 && t < 11_000 ? 9 : 1), 20_000)).toEqual([]);
    expect(firedAt(() => 5.4, 20_000)).toEqual([]);
  });

  it("is a new alert every time the score goes above 5.5 again", () => {
    const fired = firedAt((t) => (t % 20_000 >= 10_000 ? 7 : 1), 59_000); // three grimaces in one minute
    expect(fired).toHaveLength(3);
  });

  it("is one alert while the score swings around the limit, and calls again after a minute", () => {
    expect(firedAt((t) => (t % 8_000 < 4_000 ? 6 : 5.2), 55_000)).toHaveLength(1);
    expect(firedAt(() => 7, 65_000)).toHaveLength(2);
  });
});
