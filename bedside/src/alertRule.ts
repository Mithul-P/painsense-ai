// The alert rule: the smoothed score must stay at or above 6 for 10 seconds, or at or above 8
// for 5 seconds. Then nothing new for 5 minutes. One grimace or sneeze must not wake a nurse
// at 3 a.m., but severe pain should not wait as long as mild pain.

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
  private severeSince: number | null = null;
  private cooldownUntil = -Infinity;

  constructor(
    private threshold: number = CONFIG.alert.scoreThreshold,
    private sustainMs: number = CONFIG.alert.sustainMs,
    private cooldownMs: number = CONFIG.alert.cooldownMs,
    private severeThreshold: number = CONFIG.alert.severeThreshold,
    private severeSustainMs: number = CONFIG.alert.severeSustainMs,
  ) {}

  update(score: number, now: number): AlertUpdate {
    if (now < this.cooldownUntil) {
      this.clear();
      return { state: "cooldown", fired: false, aboveForS: 0 };
    }
    if (score < this.threshold) {
      this.clear();
      return { state: "idle", fired: false, aboveForS: 0 };
    }
    if (this.aboveSince === null) this.aboveSince = now;
    if (score < this.severeThreshold) this.severeSince = null;
    else this.severeSince ??= now;
    const aboveMs = now - this.aboveSince;
    if (this.progress(now) >= 1) {
      this.cooldownUntil = now + this.cooldownMs;
      return { state: "fired", fired: true, aboveForS: aboveMs / 1000 };
    }
    return { state: "building", fired: false, aboveForS: aboveMs / 1000 };
  }

  /** How close the current episode is to firing, 0 to 1. */
  progress(now: number): number {
    const part = (since: number | null, needed: number) => (since === null ? 0 : (now - since) / needed);
    return Math.min(1, Math.max(part(this.aboveSince, this.sustainMs), part(this.severeSince, this.severeSustainMs)));
  }

  private clear(): void {
    this.aboveSince = null;
    this.severeSince = null;
  }

  /** Time (ms) when the current episode started, or null when the score is below the threshold. */
  get episodeStart(): number | null {
    return this.aboveSince;
  }

  inCooldown(now: number): boolean {
    return now < this.cooldownUntil;
  }
}
