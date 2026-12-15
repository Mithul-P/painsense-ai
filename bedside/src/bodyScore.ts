// Body cues from MediaPipe Pose landmarks: restlessness, guarding and rocking (PAINAD "body
// language"). Pure code: it only sees numbers, so tests can feed it synthetic poses.

import { CONFIG } from "./config";
import { combineCues } from "./fusion";
import type { BodyReason } from "./types";
import { clamp01, TimeWindow } from "./util";

export interface Point {
  x: number;
  y: number;
  visibility?: number;
}

// MediaPipe Pose landmark indices (33 points).
export const POSE = {
  nose: 0,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
} as const;

// Points whose movement counts toward restlessness: head, shoulders, arms, hips.
const MOVEMENT_POINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24];

// Areas a hand might hold or protect: head, chest, belly, each hip.
type Area = "head" | "chest" | "belly" | "left_hip" | "right_hip";

interface Frame {
  pts: Point[];
  shoulderWidth: number;
  torso: Point;
  guardArea: Area | null;
  speed: number; // upper-body speed in shoulder widths / s (over speedBaselineMs)
}

type BodyConfig = typeof CONFIG.body;

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const visible = (p: Point | undefined) => !!p && (p.visibility ?? 1) >= 0.5;

/** One hand is held up: above the shoulder, the forearm pointing up, and not touching the head. */
export function handUp(pts: Point[]): boolean {
  const [nose, ls, rs] = [pts[POSE.nose], pts[POSE.leftShoulder], pts[POSE.rightShoulder]];
  if (![nose, ls, rs].every(visible)) return false;
  const width = Math.max(dist(ls, rs), 0.02);
  return (
    [
      [ls, pts[POSE.leftElbow], pts[POSE.leftWrist]],
      [rs, pts[POSE.rightElbow], pts[POSE.rightWrist]],
    ] as const
  ).some(([shoulder, elbow, wrist]) => {
    if (!visible(wrist) || wrist.y > shoulder.y - 0.25 * width) return false;
    if (visible(elbow) && wrist.y > elbow.y - 0.3 * width) return false;
    return dist(wrist, nose) > 0.55 * width; // scratching the face is not a call
  });
}

/** Turns a raised hand into one call, however long it stays up. */
export class HandRaise {
  private since: number | null = null;
  private seenAt = -Infinity;
  private called = false;

  /** True on the one picture where the hand has been up long enough. */
  feed(pts: Point[], t: number): boolean {
    if (handUp(pts)) {
      if (this.since === null || t - this.seenAt > 700) this.since = t;
      this.seenAt = t;
      if (this.called || t - this.since < CONFIG.hand.holdMs) return false;
      this.called = true;
      return true;
    }
    if (t - this.seenAt > CONFIG.hand.lowerMs) this.called = false;
    return false;
  }
}

export class BodyAnalyzer {
  private frames: TimeWindow<Frame>;
  private torsoHistory: TimeWindow<Point>;

  constructor(private cfg: BodyConfig = CONFIG.body) {
    this.frames = new TimeWindow(cfg.windowMs);
    this.torsoHistory = new TimeWindow(cfg.rockingWindowMs);
  }

  /** Feed one pose (33 landmarks, x and y on the same scale) seen at time `t` (ms). False when the
   *  shoulders are not in the picture, so that nothing can be measured. */
  feed(pts: Point[], t: number): boolean {
    const ls = pts[POSE.leftShoulder];
    const rs = pts[POSE.rightShoulder];
    if (!visible(ls) || !visible(rs)) return false;
    const shoulderWidth = Math.max(dist(ls, rs), 0.02);
    const shoulders = mid(ls, rs);
    const hips = visible(pts[POSE.leftHip]) && visible(pts[POSE.rightHip]) ? mid(pts[POSE.leftHip], pts[POSE.rightHip]) : null;

    let speed = 0;
    // Compare with the newest frame that is old enough.
    let from: { t: number; v: Frame } | undefined;
    for (const e of this.frames.entries()) if (t - e.t >= this.cfg.speedBaselineMs) from = e;
    if (from) {
      const dt = (t - from.t) / 1000;
      const prev = from.v.pts;
      let total = 0;
      let n = 0;
      for (const i of MOVEMENT_POINTS) {
        if (visible(pts[i]) && visible(prev[i])) {
          total += dist(pts[i], prev[i]);
          n++;
        }
      }
      if (n > 0) speed = total / n / shoulderWidth / dt;
    }

    const frame: Frame = {
      pts,
      shoulderWidth,
      torso: shoulders,
      guardArea: this.findGuardArea(pts, shoulders, hips, shoulderWidth),
      speed,
    };
    this.frames.push(t, frame);
    this.torsoHistory.push(t, { x: shoulders.x / shoulderWidth, y: shoulders.y / shoulderWidth });
    return true;
  }

  private findGuardArea(pts: Point[], shoulders: Point, hips: Point | null, sw: number): Area | null {
    const areas: [Area, Point][] = [["chest", shoulders]];
    if (visible(pts[POSE.nose])) areas.push(["head", pts[POSE.nose]]);
    if (hips) {
      areas.push(["belly", mid(shoulders, hips)]);
      areas.push(["left_hip", pts[POSE.leftHip]], ["right_hip", pts[POSE.rightHip]]);
    }
    let best: { area: Area; d: number } | null = null;
    for (const w of [pts[POSE.leftWrist], pts[POSE.rightWrist]]) {
      if (!visible(w)) continue;
      for (const [area, p] of areas) {
        const d = dist(w, p) / sw;
        if (d <= this.cfg.guardDistance && (!best || d < best.d)) best = { area, d };
      }
    }
    return best?.area ?? null;
  }

  /** Current cue strengths (0-1) over the recent window. */
  cues(now: number): Record<BodyReason, number> {
    this.frames.prune(now);
    this.torsoHistory.prune(now);
    return {
      restlessness: this.restlessness(),
      guarding: this.guarding(),
      rocking: this.rocking(),
    };
  }

  /** The body signal (0-1). */
  signal(now: number): number {
    const c = this.cues(now);
    return combineCues([c.restlessness, c.guarding, c.rocking]);
  }

  private restlessness(): number {
    const frames = this.frames.values();
    if (frames.length < 3) return 0;
    // Median-ish robustness: average after dropping the single largest jump (landmark glitches).
    const speeds = frames.slice(1).map((f) => f.speed).sort((a, b) => a - b);
    if (speeds.length > 3) speeds.pop();
    const avgSpeed = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    return clamp01((avgSpeed - this.cfg.restlessNoiseSpeed) / (this.cfg.restlessFullSpeed - this.cfg.restlessNoiseSpeed));
  }

  private guarding(): number {
    const frames = this.frames.values();
    if (frames.length < 5) return 0;
    const counts = new Map<Area, number>();
    for (const f of frames) {
      if (f.guardArea && f.speed <= this.cfg.guardMaxSpeed) counts.set(f.guardArea, (counts.get(f.guardArea) ?? 0) + 1);
    }
    const most = Math.max(0, ...counts.values());
    return clamp01(most / frames.length / this.cfg.guardFullFraction);
  }

  private rocking(): number {
    const entries = this.torsoHistory.entries();
    if (entries.length < 20) return 0;
    const t0 = entries[0].t;
    const span = (entries[entries.length - 1].t - t0) / 1000;
    if (span < 2 / this.cfg.rockingMinHz / 2) return 0; // need at least ~one full slow cycle
    let best = 0;
    for (const axis of ["x", "y"] as const) {
      best = Math.max(best, periodicity(entries.map((e) => ({ t: (e.t - t0) / 1000, v: e.v[axis] })), this.cfg));
    }
    return best;
  }

  reset(): void {
    this.frames.clear();
    this.torsoHistory.clear();
  }
}

/**
 * How strongly a 1-D signal swings back and forth in the rocking frequency band.
 * Resamples to an even 10 Hz grid, removes the mean and linear drift, then finds the best
 * autocorrelation peak between the min and max rocking periods. Returns 0-1: the peak's
 * correlation times how big the swing is compared with "full" rocking.
 */
export function periodicity(samples: { t: number; v: number }[], cfg: BodyConfig = CONFIG.body): number {
  const rate = 10;
  const duration = samples[samples.length - 1].t;
  const n = Math.floor(duration * rate) + 1;
  if (n < 10) return 0;
  const ys: number[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    while (j < samples.length - 2 && samples[j + 1].t < t) j++;
    const a = samples[j];
    const b = samples[Math.min(j + 1, samples.length - 1)];
    const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    ys.push(a.v + (b.v - a.v) * Math.min(1, Math.max(0, f)));
  }
  // Remove linear trend (slow drift is not rocking).
  const xm = (n - 1) / 2;
  const ym = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (i - xm) * (ys[i] - ym);
    sxx += (i - xm) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  const d = ys.map((y, i) => y - ym - slope * (i - xm));
  const variance = d.reduce((a, b) => a + b * b, 0) / n;
  const amplitude = Math.sqrt(2 * variance); // amplitude of an equivalent sine wave
  if (amplitude < cfg.rockingMinAmplitude) return 0;

  const minLag = Math.max(2, Math.round(rate / cfg.rockingMaxHz));
  const maxLag = Math.min(n - 5, Math.round(rate / cfg.rockingMinHz));
  let bestCorr = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += d[i] * d[i + lag];
    const corr = s / ((n - lag) * variance);
    if (corr > bestCorr) bestCorr = corr;
  }
  return clamp01(bestCorr) * clamp01(amplitude / cfg.rockingFullAmplitude);
}
