import type { Confirmation, ReasonCode, Signals } from '../types'

// The demo engine plays a scripted patient one second at a time and applies
// exactly the bedside page's rules (bedside/src/config.ts), so what the judges
// see is the real decision logic, fed with scripted signals instead of a camera:
//   score    = 10 x (0.45 face + 0.25 body + 0.30 sound)
//              (no face in view: 10 x (0.25 body + 0.30 sound) / 0.55)
//   smoothed = average of the last 5 seconds
//   alert    = smoothed >= 6 held for 10 seconds, then the blink check
//   "yes"    = two deliberate blinks within 8 seconds

export const RULES = {
  weights: { face: 0.45, body: 0.25, sound: 0.3 },
  smoothingS: 5,
  threshold: 6,
  sustainS: 10,
  listenS: 8,
  blinksForYes: 2,
} as const

/** The five areas the Unscripted judges score every idea on. */
export type JudgingArea = 'problem' | 'innovation' | 'feasibility' | 'impact' | 'ai'

export const AREA_LABEL: Record<JudgingArea, string> = {
  problem: 'Problem understanding',
  innovation: 'Innovation & originality',
  feasibility: 'Technical feasibility',
  impact: 'Impact',
  ai: 'Use of AI & tech',
}

export interface Segment {
  /** How long this part of the story lasts. */
  seconds: number
  /** Signals reached at the end of the ramp, then held. */
  to: Signals
  /** Seconds to ramp from the previous values (default: min(3, seconds)). */
  rampS?: number
  /** false = the patient's face is not in view during this segment. */
  faceVisible?: boolean
  reasons: ReasonCode[]
  caption: string
  area: JudgingArea
}

export interface Scenario {
  id: string
  patientId: string
  title: string
  summary: string
  /** What the presenter should point out when the scenario ends. */
  takeaway: string
  segments: Segment[]
  /** Seconds into the blink check at which the patient blinks (empty = no response). */
  blinksAt: number[]
  /** Played after the caregiver acknowledges: the patient settles. */
  relief: Segment[]
}

export type Phase = 'watching' | 'asking' | 'alerted' | 'relief' | 'done'

export interface PainEvent {
  patient_id: string
  ts: string
  score: number
  signals: Signals
  reasons: ReasonCode[]
  duration_s: number
  confirmed: Confirmation
}

export interface Frame {
  /** Seconds since the scenario started. */
  t: number
  phase: Phase
  signals: Signals
  faceVisible: boolean
  reasons: ReasonCode[]
  raw: number
  smoothed: number
  /** Seconds the smoothed score has been at or above the threshold (0 if not). */
  heldS: number
  caption: string
  area: JudgingArea
  /** Blink check: blinks counted so far and whether the eyes are closed this second. */
  blinks: number
  eyesClosed: boolean
  /** Set on the one frame where the pain event should be sent. */
  event?: PainEvent
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d

export function fuse(s: Signals, faceVisible: boolean): number {
  const w = RULES.weights
  const bodySound = w.body * clamp01(s.body) + w.sound * clamp01(s.sound)
  const v = faceVisible ? w.face * clamp01(s.face) + bodySound : bodySound / (w.body + w.sound)
  return Math.min(10, Math.max(0, 10 * v))
}

const CALM: Signals = { face: 0.04, body: 0.04, sound: 0.02 }

/** Signals at second `i` of a list of segments, ramping from `start`. */
function sample(segments: Segment[], i: number, start: Signals) {
  let from = start
  let t = i
  for (const seg of segments) {
    if (t < seg.seconds) {
      const ramp = seg.rampS ?? Math.min(3, seg.seconds)
      const k = ramp <= 0 ? 1 : Math.min(1, (t + 1) / ramp)
      const signals = {
        face: round(from.face + (seg.to.face - from.face) * k, 2),
        body: round(from.body + (seg.to.body - from.body) * k, 2),
        sound: round(from.sound + (seg.to.sound - from.sound) * k, 2),
      }
      return { signals, seg }
    }
    t -= seg.seconds
    from = seg.to
  }
  return null
}

const totalS = (segments: Segment[]) => segments.reduce((a, s) => a + s.seconds, 0)

/** Plays one scenario. Call step() once per second; call acknowledged() when the alert is acked. */
export class DemoRun {
  private t = 0
  private phase: Phase = 'watching'
  private rawHistory: number[] = []
  private heldS = 0
  private episodeStartT: number | null = null
  private askStartT = 0
  private blinks = 0
  private lastSegment: Segment
  private reliefStartT = 0
  private reliefFrom: Signals = CALM
  private lastSignals: Signals = CALM
  private peak = 0

  constructor(readonly scenario: Scenario, private now: () => Date = () => new Date()) {
    this.lastSegment = scenario.segments[0]
  }

  get currentPhase(): Phase {
    return this.phase
  }

  acknowledged(): void {
    if (this.phase !== 'alerted') return
    this.phase = 'relief'
    this.reliefStartT = this.t
    this.reliefFrom = this.lastSignals
  }

  step(): Frame {
    const t = this.t++
    let signals = this.lastSignals
    let seg = this.lastSegment
    let caption = seg.caption
    let area = seg.area
    let eyesClosed = false
    let event: PainEvent | undefined

    if (this.phase === 'relief') {
      const s = sample(this.scenario.relief, t - this.reliefStartT, this.reliefFrom)
      if (s) {
        signals = s.signals
        seg = s.seg
        caption = seg.caption
        area = seg.area
      } else {
        this.phase = 'done'
        caption = this.scenario.takeaway
      }
    } else if (this.phase === 'watching' || this.phase === 'asking' || this.phase === 'alerted') {
      const s = sample(this.scenario.segments, t, CALM)
      if (s) {
        signals = s.signals
        seg = s.seg
        caption = seg.caption
        area = seg.area
      } else if (this.phase === 'watching') {
        // The script ran out without an alert: that is the point of this scenario.
        this.phase = 'done'
        caption = this.scenario.takeaway
      }
    } else {
      caption = this.scenario.takeaway
    }
    this.lastSegment = seg
    this.lastSignals = signals
    const faceVisible = this.phase === 'relief' || this.phase === 'done' ? true : seg.faceVisible !== false

    const raw = round(fuse(signals, faceVisible), 2)
    this.rawHistory.push(raw)
    if (this.rawHistory.length > RULES.smoothingS) this.rawHistory.shift()
    const smoothed = round(this.rawHistory.reduce((a, b) => a + b, 0) / this.rawHistory.length, 1)

    if (this.phase === 'watching') {
      if (smoothed >= RULES.threshold) {
        if (this.episodeStartT === null) this.episodeStartT = t
        this.heldS = t - this.episodeStartT + 1
        this.peak = Math.max(this.peak, smoothed)
        if (this.heldS >= RULES.sustainS) {
          this.phase = 'asking'
          this.askStartT = t
        }
      } else {
        this.episodeStartT = null
        this.heldS = 0
      }
    }

    if (this.phase === 'asking') {
      const into = t - this.askStartT
      if (this.scenario.blinksAt.includes(into)) {
        this.blinks++
        eyesClosed = true
      }
      const yes = this.blinks >= RULES.blinksForYes
      caption = faceVisible
        ? yes
          ? 'Two blinks: the patient has confirmed the pain themselves. The alert goes out now.'
          : 'Score held above 6 for 10 seconds. Before alerting, the phone asks the patient, in their own language, to blink twice for yes.'
        : 'Score held above 6 for 10 seconds. The phone asks, but cannot see the eyes, so it waits 8 seconds and then alerts anyway.'
      area = 'innovation'
      if (yes || into >= RULES.listenS) {
        this.phase = 'alerted'
        event = {
          patient_id: this.scenario.patientId,
          ts: this.now().toISOString(),
          score: Math.min(10, round(Math.max(this.peak, smoothed), 1)),
          signals,
          reasons: [...new Set(seg.reasons)],
          duration_s: t - (this.episodeStartT ?? t) + 1,
          confirmed: yes ? 'yes' : 'no_response',
        }
      }
    } else if (this.phase === 'alerted' && !event) {
      caption = 'The caregiver now sees the alert with the reason. Click Acknowledge on the alert, as the nurse would.'
      area = 'impact'
    }

    return {
      t,
      phase: this.phase,
      signals,
      faceVisible,
      reasons: raw >= 1.5 || this.phase === 'asking' || this.phase === 'alerted' ? [...new Set(seg.reasons)] : [],
      raw,
      smoothed,
      heldS: this.phase === 'watching' || this.phase === 'asking' ? this.heldS : 0,
      caption,
      area,
      blinks: this.blinks,
      eyesClosed,
      event,
    }
  }
}

export const scenarioLength = (s: Scenario) => totalS(s.segments)
