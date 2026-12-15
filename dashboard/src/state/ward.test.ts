import { describe, expect, it } from 'vitest'
import type { Alert, Patient, TickMessage } from '../types'
import {
  alertStats,
  awaitingOutcome,
  connectivity,
  HISTORY_MS,
  initialWardState,
  openAlertFor,
  openAlerts,
  recentlyAcked,
  wardReducer,
  type WardState,
} from './ward'

const P1: Patient = { patient_id: 'bed-01', name: 'Lakshmi R', bed: 'Ward 3 · Bed 1', language: 'ta', condition: 'dementia' }
const P2: Patient = { patient_id: 'bed-02', name: 'Ramesh K', bed: 'Ward 3 · Bed 2', language: 'hi', condition: 'stroke' }

function alert(id: string, patient_id: string, created_at: string, extra: Partial<Alert> = {}): Alert {
  return {
    alert_id: id,
    patient_id,
    created_at,
    score: 7.1,
    signals: { face: 0.7, body: 0.4, sound: 0.8 },
    reasons: ['brow_lowering', 'groaning'],
    duration_s: 12,
    confirmed: 'yes',
    explanation: 'Possible pain.',
    explanation_local: 'Possible pain.',
    language: 'en',
    audio_url: null,
    status: 'open',
    acked_at: null,
    acked_by: null,
    outcome: null,
    outcome_at: null,
    ...extra,
  }
}

function tick(patient_id: string, ts: string, score: number): TickMessage {
  return { type: 'tick', patient_id, ts, score, signals: { face: 0.1, body: 0.1, sound: 0.1 }, reasons: score > 5 ? ['groaning'] : [] }
}

const snap = (state = initialWardState, patients = [P1, P2], open_alerts: Alert[] = []) =>
  wardReducer(state, { type: 'snapshot', patients, open_alerts, bedsides: [] })

describe('wardReducer: snapshot', () => {
  it('loads patients in order and open alerts, and marks ready', () => {
    const a = alert('a1', 'bed-01', '2026-12-15T21:04:15.400Z')
    const s = snap(undefined, [P1, P2], [a])
    expect(s.ready).toBe(true)
    expect(s.order).toEqual(['bed-01', 'bed-02'])
    expect(s.patients['bed-01'].patient.name).toBe('Lakshmi R')
    expect(s.patients['bed-01'].online).toBeNull()
    expect(openAlerts(s)).toEqual([a])
  })

  it('keeps chart history on reconnect, drops patients no longer listed, and drops stale open alerts', () => {
    let s = snap(undefined, [P1, P2], [alert('old', 'bed-02', '2026-12-15T20:00:00Z')])
    s = wardReducer(s, tick('bed-01', '2026-12-15T21:00:00Z', 3))
    s = wardReducer(s, { type: 'alert_ack', alert_id: 'x', acked_at: '2026-12-15T21:00:00Z', acked_by: 'n' })
    const acked = alert('done', 'bed-01', '2026-12-15T20:30:00Z', { status: 'acked', acked_at: '2026-12-15T20:31:00Z', acked_by: 'Priya' })
    s = wardReducer(s, { type: 'alert', alert: acked })
    s = snap(s, [P1], [])
    expect(s.order).toEqual(['bed-01'])
    expect(s.patients['bed-02']).toBeUndefined()
    expect(s.patients['bed-01'].history).toHaveLength(1)
    expect(s.alerts.old).toBeUndefined()
    expect(s.alerts.done.status).toBe('acked')
  })
})

describe('wardReducer: tick', () => {
  it('sets last tick, marks the bedside online and appends to history', () => {
    let s = snap()
    s = wardReducer(s, tick('bed-01', '2026-12-15T21:04:00.000Z', 1.2))
    s = wardReducer(s, tick('bed-01', '2026-12-15T21:04:01.000Z', 6.4))
    const p = s.patients['bed-01']
    expect(p.lastTick?.score).toBe(6.4)
    expect(p.online).toBe(true)
    expect(p.history.map((h) => h.score)).toEqual([1.2, 6.4])
  })

  it('keeps only the last 10 minutes of history', () => {
    let s = snap()
    const t0 = Date.parse('2026-12-15T21:00:00Z')
    s = wardReducer(s, tick('bed-01', new Date(t0).toISOString(), 1))
    s = wardReducer(s, tick('bed-01', new Date(t0 + HISTORY_MS / 2).toISOString(), 2))
    s = wardReducer(s, tick('bed-01', new Date(t0 + HISTORY_MS + 1000).toISOString(), 3))
    expect(s.patients['bed-01'].history.map((h) => h.score)).toEqual([2, 3])
  })

  it('an out-of-order tick goes into history but does not replace the newer last tick', () => {
    let s = snap()
    s = wardReducer(s, tick('bed-01', '2026-12-15T21:04:05Z', 5))
    s = wardReducer(s, tick('bed-01', '2026-12-15T21:04:03Z', 2))
    expect(s.patients['bed-01'].lastTick?.score).toBe(5)
    expect(s.patients['bed-01'].history.map((h) => h.score)).toEqual([2, 5])
  })

  it('creates a placeholder card for a patient not in the snapshot', () => {
    const s = wardReducer(snap(), tick('bed-09', '2026-12-15T21:04:05Z', 4))
    expect(s.order).toEqual(['bed-01', 'bed-02', 'bed-09'])
    expect(s.patients['bed-09'].placeholder).toBe(true)
    expect(s.patients['bed-09'].patient.name).toBe('bed-09')
  })
})

describe('wardReducer: alert', () => {
  it('adds an alert and the queue is sorted oldest first', () => {
    let s = snap()
    s = wardReducer(s, { type: 'alert', alert: alert('late', 'bed-02', '2026-12-15T21:10:00Z') })
    s = wardReducer(s, { type: 'alert', alert: alert('early', 'bed-01', '2026-12-15T21:05:00Z') })
    expect(openAlerts(s).map((a) => a.alert_id)).toEqual(['early', 'late'])
    expect(openAlertFor(s, 'bed-02')?.alert_id).toBe('late')
  })

  it('is idempotent for the same alert id', () => {
    let s = snap()
    const a = alert('a1', 'bed-01', '2026-12-15T21:05:00Z')
    s = wardReducer(s, { type: 'alert', alert: a })
    s = wardReducer(s, { type: 'alert', alert: a })
    expect(openAlerts(s)).toHaveLength(1)
  })
})

describe('wardReducer: alert_ack', () => {
  const base = () => wardReducer(snap(), { type: 'alert', alert: alert('a1', 'bed-01', '2026-12-15T21:04:15.400Z') })

  it('marks the alert acked with who and when', () => {
    const s = wardReducer(base(), { type: 'alert_ack', alert_id: 'a1', acked_at: '2026-12-15T21:05:02.000Z', acked_by: 'Nurse Priya' })
    expect(s.alerts.a1).toMatchObject({ status: 'acked', acked_at: '2026-12-15T21:05:02.000Z', acked_by: 'Nurse Priya' })
    expect(openAlerts(s)).toHaveLength(0)
    expect(recentlyAcked(s).map((a) => a.alert_id)).toEqual(['a1'])
  })

  it('ignores an ack for an unknown alert', () => {
    const before = base()
    const after = wardReducer(before, { type: 'alert_ack', alert_id: 'nope', acked_at: '2026-12-15T21:05:02Z', acked_by: 'x' })
    expect(after).toBe(before)
  })
})

describe('wardReducer: alert_explanation', () => {
  const upgrade = {
    type: 'alert_explanation' as const,
    alert_id: 'a1',
    explanation: 'Possible pain: sustained grimacing.',
    explanation_local: 'வலி இருக்கலாம்.',
    explanation_source: 'gemini' as const,
  }

  it("replaces the alert's wording and keeps everything else", () => {
    const a = alert('a1', 'bed-01', '2026-12-15T21:04:15.400Z', { audio_url: '/api/audio/a1.mp3' })
    const s = wardReducer(wardReducer(snap(), { type: 'alert', alert: a }), upgrade)
    expect(s.alerts.a1).toEqual({ ...a, explanation: upgrade.explanation, explanation_local: upgrade.explanation_local, explanation_source: 'gemini' })
    expect(openAlerts(s)).toHaveLength(1)
  })

  it('does not reopen an alert that was acknowledged before Gemini answered', () => {
    let s = wardReducer(snap(), { type: 'alert', alert: alert('a1', 'bed-01', '2026-12-15T21:04:15.400Z') })
    s = wardReducer(s, { type: 'alert_ack', alert_id: 'a1', acked_at: '2026-12-15T21:04:20Z', acked_by: 'Nurse Priya' })
    s = wardReducer(s, upgrade)
    expect(s.alerts.a1).toMatchObject({ status: 'acked', acked_by: 'Nurse Priya', explanation_source: 'gemini' })
  })

  it('ignores an upgrade for an unknown alert', () => {
    const before = snap()
    expect(wardReducer(before, upgrade)).toBe(before)
  })
})

describe('wardReducer: bedside_status', () => {
  it('sets online and offline', () => {
    let s: WardState = snap()
    s = wardReducer(s, { type: 'bedside_status', patient_id: 'bed-02', online: true, ts: '2026-12-15T21:04:00Z' })
    expect(s.patients['bed-02'].online).toBe(true)
    s = wardReducer(s, { type: 'bedside_status', patient_id: 'bed-02', online: false, ts: '2026-12-15T21:04:09Z' })
    expect(s.patients['bed-02'].online).toBe(false)
  })
})

describe('reset and unknown messages', () => {
  it('reset returns the initial state', () => {
    expect(wardReducer(snap(), { type: 'reset' })).toBe(initialWardState)
  })
  it('an unknown message type changes nothing', () => {
    const s = snap()
    expect(wardReducer(s, { type: 'surprise' } as never)).toBe(s)
  })
})

describe('connectivity', () => {
  const now = Date.parse('2026-12-15T21:04:10Z')
  it('is unknown before any data, online with a fresh tick, stale after 5 s, offline when told', () => {
    let s = snap()
    expect(connectivity(s.patients['bed-01'], now)).toBe('unknown')
    s = wardReducer(s, tick('bed-01', '2026-12-15T21:04:09Z', 1))
    expect(connectivity(s.patients['bed-01'], now)).toBe('online')
    expect(connectivity(s.patients['bed-01'], now + 6000)).toBe('stale')
    s = wardReducer(s, { type: 'bedside_status', patient_id: 'bed-01', online: false, ts: '2026-12-15T21:04:10Z' })
    expect(connectivity(s.patients['bed-01'], now)).toBe('offline')
  })
})

describe('wardReducer: snapshot bedsides', () => {
  it('sets online state and last reading from the snapshot', () => {
    const last = tick('bed-01', '2026-12-15T21:04:00Z', 6.4)
    const s = wardReducer(initialWardState, {
      type: 'snapshot',
      patients: [P1, P2],
      open_alerts: [],
      bedsides: [
        { patient_id: 'bed-01', online: true, last_tick: last },
        { patient_id: 'bed-02', online: false, last_tick: null },
      ],
    })
    expect(s.patients['bed-01'].online).toBe(true)
    expect(s.patients['bed-01'].lastTick).toEqual(last)
    expect(s.patients['bed-01'].history).toEqual([{ t: Date.parse(last.ts), score: 6.4 }])
    expect(s.patients['bed-02'].online).toBe(false)
    expect(s.patients['bed-02'].lastTick).toBeNull()
  })

  it('keeps a newer tick already held over an older snapshot tick', () => {
    let s = snap(undefined, [P1])
    const newer = tick('bed-01', '2026-12-15T21:05:00Z', 2)
    s = wardReducer(s, newer)
    s = wardReducer(s, {
      type: 'snapshot',
      patients: [P1],
      open_alerts: [],
      bedsides: [{ patient_id: 'bed-01', online: true, last_tick: tick('bed-01', '2026-12-15T21:04:00Z', 7) }],
    })
    expect(s.patients['bed-01'].lastTick).toEqual(newer)
  })
})

describe('wardReducer: patient', () => {
  it('adds a new patient card at the end', () => {
    const s = wardReducer(snap(undefined, [P1]), { type: 'patient', patient: P2 })
    expect(s.order).toEqual(['bed-01', 'bed-02'])
    expect(s.patients['bed-02'].patient).toEqual(P2)
  })

  it('replaces a placeholder card with the real patient', () => {
    let s = snap(undefined, [P1])
    s = wardReducer(s, tick('bed-02', '2026-12-15T21:04:00Z', 1))
    expect(s.patients['bed-02'].placeholder).toBe(true)
    s = wardReducer(s, { type: 'patient', patient: P2 })
    expect(s.patients['bed-02'].placeholder).toBeUndefined()
    expect(s.patients['bed-02'].patient.name).toBe(P2.name)
    expect(s.patients['bed-02'].lastTick).not.toBeNull()
    expect(s.order).toEqual(['bed-01', 'bed-02'])
  })
})

describe('wardReducer: alert_update', () => {
  it("replaces the alert with the patient's answer", () => {
    const a = alert('a1', 'bed-01', '2026-12-15T21:04:15.400Z', { confirmed: 'pending' })
    let s = wardReducer(snap(), { type: 'alert', alert: a })
    s = wardReducer(s, { type: 'alert_update', alert: { ...a, confirmed: 'yes', explanation: 'Possible pain. Patient confirmed by blinking.' } })
    expect(openAlerts(s)).toHaveLength(1)
    expect(s.alerts.a1.confirmed).toBe('yes')
  })
})

describe('outcomes and history', () => {
  const now = Date.parse('2026-12-15T21:30:00Z')
  const acked = (id: string, extra: Partial<Alert> = {}) =>
    alert(id, 'bed-01', '2026-12-15T21:20:00Z', { status: 'acked', acked_at: '2026-12-15T21:21:00Z', acked_by: 'Nurse Priya', ...extra })

  it('history adds past alerts but never an open one', () => {
    const s = wardReducer(snap(), { type: 'history', alerts: [acked('done'), alert('open', 'bed-02', '2026-12-15T21:25:00Z')] })
    expect(recentlyAcked(s).map((a) => a.alert_id)).toEqual(['done'])
    expect(openAlerts(s)).toEqual([])
  })

  it('asks what was found until someone says so, for one hour', () => {
    let s = wardReducer(snap(), { type: 'history', alerts: [acked('a1')] })
    expect(awaitingOutcome(s, now).map((a) => a.alert_id)).toEqual(['a1'])
    expect(awaitingOutcome(s, now + 2 * 60 * 60 * 1000)).toEqual([])
    s = wardReducer(s, { type: 'alert_update', alert: acked('a1', { outcome: 'real_pain', outcome_at: '2026-12-15T21:22:00Z' }) })
    expect(awaitingOutcome(s, now)).toEqual([])
  })

  it('counts response time and how many alerts were real', () => {
    const stats = alertStats([
      acked('a', { outcome: 'real_pain' }),
      acked('b', { outcome: 'false_alarm', acked_at: '2026-12-15T21:23:00Z' }),
      alert('c', 'bed-02', '2026-12-15T21:25:00Z'),
    ])
    expect(stats).toEqual({ avgResponseMs: 120_000, responses: 2, judged: 2, real: 1 })
    expect(alertStats([])).toEqual({ avgResponseMs: null, responses: 0, judged: 0, real: 0 })
  })
})
