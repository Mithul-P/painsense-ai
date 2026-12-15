// Reads the patient's answer from the Face Landmarker's eyeBlinkLeft / eyeBlinkRight scores.
// "Yes" = two blinks: two slow ones, or two quick ones right after each other. Single quick blinks
//         are what everybody does all the time, so they do not count.
// "No"  = both eyes closed for about two seconds, then open again.
// "Closed" is measured against this person's own open eyes: with small eyes, glasses or a camera
// that looks up, the open eye already gives a high score, or a full blink only a low one.

import { CONFIG } from "./config";
import type { Answer } from "./types";
import { clamp01, TimeWindow } from "./util";

type BlinkConfig = Record<keyof typeof CONFIG.blink, number>;

export class BlinkCounter {
  private closedSince: number | null = null;
  private blinks: { t: number; slow: boolean }[] = [];
  private noTimes: number[] = [];
  private squeezed = false;
  private last: { t: number; v: number } | null = null;
  private recent: TimeWindow<number>;

  constructor(private cfg: BlinkConfig = CONFIG.blink) {
    this.recent = new TimeWindow(cfg.openWindowMs);
  }

  /** The score of this person's open eyes: the lower part of the last seconds. */
  private get open(): number {
    const sorted = [...this.recent.values()].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor(sorted.length * 0.25)] : 0;
  }

  get eyesClosed(): boolean {
    return this.closedSince !== null;
  }

  /** Only learns how the open eyes look. Call it on every frame while nobody is being asked. */
  watch(eyeBlinkLeft: number, eyeBlinkRight: number, t: number): void {
    this.recent.push(t, (eyeBlinkLeft + eyeBlinkRight) / 2);
  }

  /** Feed one video frame. `brow` is how far the brows are pulled down, compared with the relaxed
   *  face. Returns true if this frame completed a blink. */
  feed(eyeBlinkLeft: number, eyeBlinkRight: number, t: number, brow = 0): boolean {
    this.watch(eyeBlinkLeft, eyeBlinkRight, t);
    const v = (eyeBlinkLeft + eyeBlinkRight) / 2;
    const before = this.last;
    this.last = { t, v };
    const open = Math.min(this.open, this.cfg.maxOpenLevel);
    const closedAt = open + Math.max(this.cfg.minRise, this.cfg.closedShare * (this.cfg.fullyClosed - open));
    const openAt = open + 0.6 * (closedAt - open);
    // Where the eyes passed the limit between two frames. A slow camera sees a blink in one or two frames only.
    const crossed = () => (before && before.v !== v ? before.t + clamp01((closedAt - before.v) / (v - before.v)) * (t - before.t) : t);

    if (this.closedSince === null) {
      if (v >= closedAt && Math.min(eyeBlinkLeft, eyeBlinkRight) >= openAt) {
        this.closedSince = crossed();
        this.squeezed = false;
      }
      return false;
    }
    if (brow >= this.cfg.noMaxBrow) this.squeezed = true;
    if (v < openAt) {
      const closedMs = crossed() - this.closedSince;
      this.closedSince = null;
      if (closedMs >= this.cfg.minClosedMs && closedMs <= this.cfg.maxClosedMs) {
        this.blinks.push({ t, slow: closedMs >= this.cfg.slowMs });
        return true;
      }
      if (closedMs >= this.cfg.noMinClosedMs && closedMs <= this.cfg.noMaxClosedMs && !this.squeezed) this.noTimes.push(t);
    }
    return false;
  }

  /** Blinks to show as counted: slow ones, and quick ones that still may get, or have, a partner. */
  get count(): number {
    const now = this.last?.t ?? 0;
    const paired = this.times.length;
    if (paired) return paired;
    const b = this.blinks.at(-1);
    return b && now - b.t <= (b.slow ? this.cfg.slowPairMs : this.cfg.quickPairMs) ? 1 : 0;
  }

  /** The blinks that belong to a pair. */
  get times(): readonly number[] {
    const near = (a: { t: number; slow: boolean }, b?: { t: number; slow: boolean }) =>
      b !== undefined && Math.abs(a.t - b.t) <= (a.slow && b.slow ? this.cfg.slowPairMs : this.cfg.quickPairMs);
    return this.blinks.filter((b, i) => near(b, this.blinks[i - 1]) || near(b, this.blinks[i + 1])).map((b) => b.t);
  }

  /** When the patient answered "no". */
  get noes(): readonly number[] {
    return this.noTimes;
  }

  /** Forgets the answer, but keeps what it learned about this person's open eyes. */
  reset(): void {
    this.noTimes = [];
    this.closedSince = null;
    this.blinks = [];
    this.last = null;
  }
}

/** The answer given between `start` and `start + listenMs`. If both were seen, "yes" wins: missing
 *  pain is worse than checking once too often. */
export function decideConfirmation(answer: Pick<BlinkCounter, "times" | "noes">, start: number, listenMs: number = CONFIG.blink.listenMs): Answer {
  const inWindow = (times: readonly number[]) => times.filter((t) => t >= start && t <= start + listenMs).length;
  if (inWindow(answer.times) >= CONFIG.blink.blinksForYes) return "yes";
  return inWindow(answer.noes) > 0 ? "no" : "no_response";
}
