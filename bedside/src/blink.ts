// Counts deliberate blinks from the Face Landmarker's eyeBlinkLeft / eyeBlinkRight scores.
// A deliberate blink = both eyes closed for at least 0.2 s (a normal blink lasts ~0.1 s).

import { CONFIG } from "./config";

type BlinkConfig = typeof CONFIG.blink;

export class BlinkCounter {
  private closedSince: number | null = null;
  private blinkTimes: number[] = [];

  constructor(private cfg: BlinkConfig = CONFIG.blink) {}

  /** Feed one video frame. Returns true if this frame completed a deliberate blink. */
  feed(eyeBlinkLeft: number, eyeBlinkRight: number, t: number): boolean {
    const closed = eyeBlinkLeft >= this.cfg.closedThreshold && eyeBlinkRight >= this.cfg.closedThreshold;
    const open = eyeBlinkLeft < this.cfg.openThreshold && eyeBlinkRight < this.cfg.openThreshold;

    if (this.closedSince === null) {
      if (closed) this.closedSince = t;
      return false;
    }
    if (open) {
      const closedMs = t - this.closedSince;
      this.closedSince = null;
      if (closedMs >= this.cfg.minClosedMs && closedMs <= this.cfg.maxClosedMs) {
        this.blinkTimes.push(t);
        return true;
      }
    }
    return false;
  }

  get count(): number {
    return this.blinkTimes.length;
  }

  get times(): readonly number[] {
    return this.blinkTimes;
  }

  reset(): void {
    this.closedSince = null;
    this.blinkTimes = [];
  }
}

/** "yes" if the patient made enough deliberate blinks between `start` and `start + listenMs`. */
export function decideConfirmation(
  blinkTimes: readonly number[],
  start: number,
  cfg: BlinkConfig = CONFIG.blink,
): "yes" | "no_response" {
  const inWindow = blinkTimes.filter((t) => t >= start && t <= start + cfg.listenMs);
  return inWindow.length >= cfg.blinksForYes ? "yes" : "no_response";
}
