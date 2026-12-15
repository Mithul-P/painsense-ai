// Reads the patient's answer from the Face Landmarker's eyeBlinkLeft / eyeBlinkRight scores.
// "Yes" = two deliberate blinks: both eyes closed for at least 0.2 s (a normal blink lasts ~0.1 s).
// "No"  = both eyes closed for about two seconds, then open again.

import { CONFIG } from "./config";
import type { Answer } from "./types";

type BlinkConfig = typeof CONFIG.blink;

export class BlinkCounter {
  private closedSince: number | null = null;
  private blinkTimes: number[] = [];
  private noTimes: number[] = [];
  private squeezed = false;

  constructor(private cfg: BlinkConfig = CONFIG.blink) {}

  /** Feed one video frame. `brow` is how far the brows are pulled down, compared with the relaxed
   *  face. Returns true if this frame completed a deliberate blink. */
  feed(eyeBlinkLeft: number, eyeBlinkRight: number, t: number, brow = 0): boolean {
    const closed = eyeBlinkLeft >= this.cfg.closedThreshold && eyeBlinkRight >= this.cfg.closedThreshold;
    const open = eyeBlinkLeft < this.cfg.openThreshold && eyeBlinkRight < this.cfg.openThreshold;

    if (this.closedSince === null) {
      if (closed) {
        this.closedSince = t;
        this.squeezed = false;
      }
      return false;
    }
    if (brow >= this.cfg.noMaxBrow) this.squeezed = true;
    if (open) {
      const closedMs = t - this.closedSince;
      this.closedSince = null;
      if (closedMs >= this.cfg.minClosedMs && closedMs <= this.cfg.maxClosedMs) {
        this.blinkTimes.push(t);
        return true;
      }
      if (closedMs >= this.cfg.noMinClosedMs && closedMs <= this.cfg.noMaxClosedMs && !this.squeezed) this.noTimes.push(t);
    }
    return false;
  }

  get count(): number {
    return this.blinkTimes.length;
  }

  get times(): readonly number[] {
    return this.blinkTimes;
  }

  /** When the patient answered "no". */
  get noes(): readonly number[] {
    return this.noTimes;
  }

  reset(): void {
    this.noTimes = [];
    this.closedSince = null;
    this.blinkTimes = [];
  }
}

/** The answer given between `start` and `start + listenMs`. If both were seen, "yes" wins: missing
 *  pain is worse than checking once too often. */
export function decideConfirmation(answer: Pick<BlinkCounter, "times" | "noes">, start: number, cfg: BlinkConfig = CONFIG.blink): Answer {
  const inWindow = (times: readonly number[]) => times.filter((t) => t >= start && t <= start + cfg.listenMs).length;
  if (inWindow(answer.times) >= cfg.blinksForYes) return "yes";
  return inWindow(answer.noes) > 0 ? "no" : "no_response";
}
