// The alert rule: the smoothed score must stay at or above 6 for 10 seconds, then nothing new
// for 5 minutes. One grimace or sneeze must not wake a nurse at 3 a.m.

import { CONFIG } from "./config";

export type AlertState = "idle" | "building" | "fired" | "cooldown";

export interface AlertUpdate {
  state: AlertState;
  /** True only on the single update where the alert fires. */
  fired: boolean;
  /** Seconds the score has been at or above the threshold in the current episode. */
  aboveForS: number;
}

export class AlertRule {
  private aboveSince: number | null = null;
  private cooldownUntil = -Infinity;

  constructor(
    private threshold: number = CONFIG.alert.scoreThreshold,
    private sustainMs: number = CONFIG.alert.sustainMs,
    private cooldownMs: number = CONFIG.alert.cooldownMs,
  ) {}

  update(score: number, now: number): AlertUpdate {
    if (now < this.cooldownUntil) {
      this.aboveSince = null;
      return { state: "cooldown", fired: false, aboveForS: 0 };
    }
    if (score < this.threshold) {
      this.aboveSince = null;
      return { state: "idle", fired: false, aboveForS: 0 };
    }
    if (this.aboveSince === null) this.aboveSince = now;
    const aboveMs = now - this.aboveSince;
    if (aboveMs >= this.sustainMs) {
      this.cooldownUntil = now + this.cooldownMs;
      return { state: "fired", fired: true, aboveForS: aboveMs / 1000 };
    }
    return { state: "building", fired: false, aboveForS: aboveMs / 1000 };
  }

  /** Time (ms) when the current episode started, or null when the score is below the threshold. */
  get episodeStart(): number | null {
    return this.aboveSince;
  }

  inCooldown(now: number): boolean {
    return now < this.cooldownUntil;
  }
}
