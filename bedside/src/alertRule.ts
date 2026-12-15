// The alert rule: the smoothed score (the average of 3 seconds) reached 5.5 and was there for half a
// second. Once it has fallen below 5 again, the next rise above 5.5 is a new alert. While it stays
// high without a break, the nurse is called again after one minute. The times are in CONFIG.alert: a ward that wants fewer
// alerts can ask for more seconds, added up over the last 20 seconds because pain comes in waves.

import { CONFIG } from "./config";

export type AlertState = "idle" | "building" | "fired" | "cooldown";

export interface AlertUpdate {
  state: AlertState;
  /** True only on the single update where the alert fires. */
  fired: boolean;
  /** Seconds in total the score has been at or above the threshold in the current episode. */
  aboveForS: number;
}

/** A stretch of time between two readings that were both high. `score` is the lower of the two. */
interface HighSpan {
  from: number;
  to: number;
  score: number;
}

export class AlertRule {
  private spans: HighSpan[] = [];
  private last: { t: number; score: number } | null = null;
  private cooldownUntil = -Infinity;

  constructor(
    private threshold: number = CONFIG.alert.scoreThreshold,
    private sustainMs: number = CONFIG.alert.sustainMs,
    private cooldownMs: number = CONFIG.alert.cooldownMs,
    private severeThreshold: number = CONFIG.alert.severeThreshold,
    private severeSustainMs: number = CONFIG.alert.severeSustainMs,
    private windowMs: number = CONFIG.alert.windowMs,
    private releaseBelow: number = CONFIG.alert.releaseBelow,
  ) {}

  /** The pain went down after an alert, so the next rise is a new one. Also called while the
   *  patient is being asked. Not at 5.4: a score that swings around the limit is one alert. */
  noticeDrop(score: number): void {
    if (score < this.releaseBelow) this.cooldownUntil = -Infinity;
  }

  update(score: number, now: number): AlertUpdate {
    this.noticeDrop(score);
    if (now < this.cooldownUntil) {
      this.spans = [];
      this.last = null;
      return { state: "cooldown", fired: false, aboveForS: 0 };
    }
    const both = this.last ? Math.min(this.last.score, score) : -Infinity;
    if (this.last && both >= this.threshold) this.spans.push({ from: this.last.t, to: now, score: both });
    this.last = { t: now, score };
    this.spans = this.spans.filter((s) => s.to > now - this.windowMs);

    if (this.episodeStart === null) return { state: "idle", fired: false, aboveForS: 0 };
    const aboveForS = this.totalMs(this.threshold, now) / 1000;
    if (this.progress(now) >= 1) {
      this.cooldownUntil = now + this.cooldownMs;
      return { state: "fired", fired: true, aboveForS };
    }
    return { state: "building", fired: false, aboveForS };
  }

  /** Starts counting again from zero. The quiet time after an alert stays. For after a
   *  break in the readings, which must not count as time in pain. */
  forget(): void {
    this.spans = [];
    this.last = null;
  }

  /** Milliseconds at or above `level` within the window, including the time since the last reading. */
  private totalMs(level: number, now: number): number {
    const start = now - this.windowMs;
    let total = 0;
    for (const s of this.spans) if (s.score >= level) total += Math.max(0, s.to - Math.max(s.from, start));
    if (this.last && this.last.score >= level) total += now - this.last.t;
    return total;
  }

  /** How close the current episode is to firing, 0 to 1. */
  progress(now: number): number {
    return Math.min(
      1,
      Math.max(this.totalMs(this.threshold, now) / this.sustainMs, this.totalMs(this.severeThreshold, now) / this.severeSustainMs),
    );
  }

  /** Time (ms) when the current episode started, or null when the score was not high lately. */
  get episodeStart(): number | null {
    if (this.spans.length) return this.spans[0].from;
    return this.last && this.last.score >= this.threshold ? this.last.t : null;
  }

  inCooldown(now: number): boolean {
    return now < this.cooldownUntil;
  }
}
