import { AlertRule } from '@bedside/alertRule'
import { CONFIG } from '@bedside/config'
import { clearPainFace, fuseScore, ScoreSmoother } from '@bedside/fusion'
import { ALL_REASONS } from '@bedside/types'
import type { Confirmation, ReasonCode, Signals } from '../types'

// The demo engine plays a scripted patient one second at a time through the
// bedside phone's own scoring and alert code (bedside/src), so what the judges
// see is the real decision logic, fed with scripted signals instead of a camera.

export const RULES = {
  weights: CONFIG.fusion.weights,
  threshold: CONFIG.alert.scoreThreshold,
  sustainS: CONFIG.alert.sustainMs / 1000,
  severeThreshold: CONFIG.alert.severeThreshold,
  severeSustainS: CONFIG.alert.severeSustainMs / 1000,
  listenS: CONFIG.blink.listenMs / 1000,
  blinksForYes: CONFIG.blink.blinksForYes,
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
  /** Seconds into the question at which the patient blinks (empty = no response). */
  blinksAt: number[]
  /** Played after the nurse says they are coming: the patient settles. */
  relief: Segment[]
}

/** 'asking' starts with the alert: the nurse is called first, then the patient is asked. */
export type Phase = 'watching' | 'asking' | 'alerted' | 'relief' | 'done'

export interface PainEvent {
  event_id: string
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
  /** Blinks counted so far and whether the eyes are closed this second. */
  blinks: number
  eyesClosed: boolean
  /** Set on the one frame where the alert is sent. */
  event?: PainEvent
  /** Set on the one frame where the patient's answer is known. */
  answer?: 'yes' | 'no_response'
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d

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

/** Plays one scenario. Call step() once per second; call acknowledged() when a nurse is on the way. */
export class DemoRun {
  private t = 0
  private phase: Phase = 'watching'
  private smoother = new ScoreSmoother()
  private rule = new AlertRule()
  private seen = new Set<ReasonCode>()
  private peak = 0
  private held = ''
  private askStartT = 0
  private blinks = 0
  private nurseComing = false
  private lastSegment: Segment
  private reliefStartT = 0
  private reliefFrom: Signals = CALM
  private lastSignals: Signals = CALM

  constructor(readonly scenario: Scenario, private now: () => Date = () => new Date()) {
    this.lastSegment = scenario.segments[0]
  }

  get currentPhase(): Phase {
    return this.phase
  }

  /** A nurse may answer while the patient is still being asked; the question is finished first. */
  acknowledged(): void {
    if (this.phase === 'asking') this.nurseComing = true
    if (this.phase === 'alerted') this.startRelief()
  }

  private startRelief() {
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
    let answer: Frame['answer']

    const script =
      this.phase === 'relief'
        ? sample(this.scenario.relief, t - this.reliefStartT, this.reliefFrom)
        : this.phase === 'done'
          ? null
          : sample(this.scenario.segments, t, CALM)
    if (script) {
      signals = script.signals
      seg = script.seg
      caption = seg.caption
      area = seg.area
    } else if (this.phase !== 'asking' && this.phase !== 'alerted') {
      // The story is over. Without an alert, that is the point of this scenario.
      this.phase = 'done'
      caption = this.scenario.takeaway
    }
    this.lastSegment = seg
    this.lastSignals = signals
    const faceVisible = this.phase === 'relief' || this.phase === 'done' ? true : seg.faceVisible !== false

    const clear = clearPainFace(Object.fromEntries(seg.reasons.map((r) => [r, 1])))
    const raw = round(fuseScore(signals, undefined, faceVisible, clear), 2)
    const smoothed = this.smoother.push(t * 1000, raw)
    let heldS = 0

    if (this.phase === 'watching') {
      const update = this.rule.update(smoothed, t * 1000)
      heldS = update.aboveForS
      if (update.state === 'building' || update.fired) {
        this.peak = Math.max(this.peak, smoothed)
        seg.reasons.forEach((r) => this.seen.add(r))
      } else {
        this.peak = 0
        this.seen.clear()
      }
      if (update.fired) {
        this.phase = 'asking'
        this.askStartT = t
        this.held =
          update.aboveForS >= RULES.sustainS
            ? `above ${RULES.threshold} for ${RULES.sustainS} seconds`
            : `above ${RULES.severeThreshold} for ${RULES.severeSustainS} seconds, which means severe pain`
        event = {
          event_id: crypto.randomUUID(),
          patient_id: this.scenario.patientId,
          ts: this.now().toISOString(),
          score: this.peak,
          signals,
          reasons: ALL_REASONS.filter((r) => this.seen.has(r)),
          duration_s: update.aboveForS,
          confirmed: 'pending',
        }
      }
    }

    if (this.phase === 'asking') {
      const into = t - this.askStartT
      if (this.scenario.blinksAt.includes(into)) {
        this.blinks++
        eyesClosed = true
      }
      const yes = this.blinks >= RULES.blinksForYes
      area = 'innovation'
      caption = yes
        ? 'Two blinks: the patient has confirmed the pain. The nurse sees the answer on the alert straight away.'
        : faceVisible
          ? `The score stayed ${this.held}, so the nurse is called at once. Now the phone asks the patient, in their own language.`
          : `The score stayed ${this.held}, so the nurse is called at once. The phone also asks the patient, but cannot see the eyes.`
      if (yes || into >= RULES.listenS) {
        answer = yes ? 'yes' : 'no_response'
        this.phase = 'alerted'
        if (this.nurseComing) this.startRelief()
      }
    } else if (this.phase === 'alerted') {
      caption = 'The nurse sees where to go and why. Press "I\'m on my way" on the alert, as the nurse would.'
      area = 'impact'
    }

    return {
      t,
      phase: this.phase,
      signals,
      faceVisible,
      reasons: raw >= 1.5 || this.phase === 'asking' || this.phase === 'alerted' ? [...seg.reasons] : [],
      raw,
      smoothed,
      heldS,
      caption,
      area,
      blinks: this.blinks,
      eyesClosed,
      event,
      answer,
    }
  }
}
