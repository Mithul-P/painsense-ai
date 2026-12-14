import { describe, expect, it } from "vitest";
import { AlertRule } from "../src/alertRule";

/** Runs the rule at 4 Hz over a score function and returns the times (ms) it fired. */
function run(rule: AlertRule, scoreAt: (t: number) => number, untilMs: number, stepMs = 250): number[] {
  const fired: number[] = [];
  for (let t = 0; t <= untilMs; t += stepMs) if (rule.update(scoreAt(t), t).fired) fired.push(t);
  return fired;
}

describe("AlertRule (score >= 6 for 10 s, then 5 min cooldown)", () => {
  it("fires after exactly 10 s at or above 6", () => {
    const rule = new AlertRule(6, 10_000, 300_000);
    expect(run(rule, () => 6, 20_000)).toEqual([10_000]);
  });

  it("does not fire for 9.75 s above the threshold", () => {
    const rule = new AlertRule(6, 10_000, 300_000);
    expect(run(rule, (t) => (t < 9_750 ? 7 : 2), 30_000)).toEqual([]);
  });

  it("restarts the 10 s count when the score dips below 6", () => {
    const rule = new AlertRule(6, 10_000, 300_000);
    // Above for 8 s, dips at 8 s, above again from 8.25 s -> fires at 18.25 s.
    expect(run(rule, (t) => (t === 8_000 ? 5.9 : 8), 25_000)).toEqual([18_250]);
  });

  it("stays quiet during the 5 minute cooldown, then can fire again", () => {
    const rule = new AlertRule(6, 10_000, 300_000);
    const fired = run(rule, () => 9, 330_000, 250);
    expect(fired[0]).toBe(10_000);
    // Cooldown ends at 310 s; the score must then be high for another 10 s.
    expect(fired[1]).toBe(320_000);
    expect(fired.length).toBe(2);
  });

  it("reports state while building", () => {
    const rule = new AlertRule(6, 10_000, 300_000);
    expect(rule.update(2, 0).state).toBe("idle");
    expect(rule.update(6.5, 1000).state).toBe("building");
    const u = rule.update(6.5, 4000);
    expect(u.state).toBe("building");
    expect(u.aboveForS).toBe(3);
    expect(rule.episodeStart).toBe(1000);
  });
});
