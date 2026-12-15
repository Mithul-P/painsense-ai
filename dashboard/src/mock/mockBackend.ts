import mockAlerts from '@shared/mock/alerts.json'
import mockPatients from '@shared/mock/patients.json'
import mockTicks from '@shared/mock/ticks.json'
import type { Backend, ConnectionState } from '../api/backend'
import type { PainEvent } from '../demo/engine'
import { reasonLabel } from '../lib/reasons'
import type { Alert, Confirmation, DashboardMessage, Handover, Language, Patient, ReasonCode, Signals, TickMessage } from '../types'

// In-browser stand-in for the backend, used when VITE_USE_MOCK=true or when
// the real backend cannot be reached. It starts from the contract's own
// sample data (shared/mock) and then simulates the live ward:
//   - one tick per patient per second, wandering around a baseline
//   - every ~45 s one patient (taking turns) rises above 6, holds for 10 s
//     like the real bedside rule, and an alert is created
//   - one bedside phone drops offline for a few seconds now and then
//   - acknowledging works and broadcasts alert_ack like the backend does

export const SEED_PATIENTS = mockPatients as Patient[]
export const SEED_ALERTS = mockAlerts as Alert[]
export const SEED_TICKS = mockTicks as TickMessage[]

export const EPISODE_EVERY_MS = 45_000
const FIRST_EPISODE_AT_MS = 12_000
const RISE_STEPS = 6
const HOLD_STEPS = 10
const FALL_STEPS = 30

interface Profile {
  base: number
  reasons: ReasonCode[]
  en: string
  local: Partial<Record<Language, string>>
}

// What a pain episode looks like for each sample patient, written to match
// their condition (face cues for dementia, rocking for autism, and so on).
const PROFILES: Record<string, Profile> = {
  'bed-01': {
    base: 1.4,
    reasons: ['brow_lowering', 'eye_tightening', 'groaning'],
    en: 'grimacing and groaning',
    local: { ta: 'முகம் சுளித்தல் மற்றும் முனகல்' },
  },
  'bed-02': {
    base: 0.8,
    reasons: ['eye_tightening', 'guarding', 'heavy_breathing'],
    en: 'eyes squeezed and guarding the left arm',
    local: { hi: 'आँखें सिकोड़ना और बाएँ हाथ को बचाना' },
  },
  'bed-03': {
    base: 3.0,
    reasons: ['restlessness', 'rocking', 'crying'],
    en: 'restless rocking and crying',
    local: {},
  },
  'bed-04': {
    base: 2.0,
    reasons: ['brow_lowering', 'mouth_open_tense', 'heavy_breathing'],
    en: 'tense face and heavy breathing',
    local: { ta: 'முகம் இறுக்கம் மற்றும் கனமான சுவாசம்' },
  },
}

const DEFAULT_PROFILE: Profile = { base: 1.5, reasons: ['brow_lowering', 'groaning'], en: 'grimacing and groaning', local: {} }

export function buildExplanation(
  profile: Profile,
  language: Language,
  duration: number,
  confirmed: Confirmation,
): { explanation: string; explanation_local: string } {
  const yes = confirmed === 'yes'
  const explanation = `Possible pain: ${profile.en} for ${duration} seconds. ${yes ? 'Patient confirmed by blinking.' : 'No blink response.'}`
  const phrase = profile.local[language]
  let explanation_local = explanation
  if (language === 'ta' && phrase) {
    explanation_local = `சாத்தியமான வலி: ${duration} விநாடிகள் ${phrase}. ${yes ? 'நோயாளி கண் சிமிட்டி உறுதிப்படுத்தினார்.' : 'கண் சிமிட்டல் பதில் இல்லை.'}`
  } else if (language === 'hi' && phrase) {
    explanation_local = `संभावित दर्द: ${duration} सेकंड तक ${phrase}। ${yes ? 'मरीज़ ने पलकें झपकाकर पुष्टि की।' : 'पलकों से कोई जवाब नहीं।'}`
  }
  return { explanation, explanation_local }
}

type Phase = 'baseline' | 'rising' | 'holding' | 'falling'

interface SimPatient {
  patient: Patient
  profile: Profile
  score: number
  phase: Phase
  step: number
  peak: number
  offlineUntil: number
}

const round1 = (n: number) => Math.round(Math.min(10, Math.max(0, n)) * 10) / 10
const round2 = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100

function uuid(random: () => number): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(random() * 16)
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

/** Turn a score into signals and reasons that look like a real bedside tick. */
function describe(sim: SimPatient): { signals: Signals; reasons: ReasonCode[] } {
  const k = sim.score / 10
  const p = sim.profile
  const weights = {
    face: p.reasons.filter((r) => ['brow_lowering', 'eye_tightening', 'nose_wrinkle', 'lip_raise', 'mouth_open_tense'].includes(r)).length,
    body: p.reasons.filter((r) => ['restlessness', 'guarding', 'rocking'].includes(r)).length,
    sound: p.reasons.filter((r) => ['groaning', 'crying', 'screaming', 'heavy_breathing'].includes(r)).length,
  }
  const signals = {
    face: round2(k * (0.5 + weights.face * 0.2)),
    body: round2(k * (0.4 + weights.body * 0.25)),
    sound: round2(k * (0.4 + weights.sound * 0.25)),
  }
  // Reasons appear as the score climbs: first one at 3.5, all of them by 6.
  const shown = sim.score < 3.5 ? 0 : sim.score < 5 ? 1 : sim.score < 6 ? 2 : p.reasons.length
  return { signals, reasons: p.reasons.slice(0, shown) }
}

export interface MockOptions {
  now?: () => number
  random?: () => number
  /** Milliseconds between ticks. */
  tickMs?: number
  /** Simulated network delay for REST calls and broadcasts. */
  latencyMs?: number
  /** Seconds of tick history to backfill on connect, so the chart starts filled. */
  backfillS?: number
}

export class MockBackend implements Backend {
  private alerts: Alert[]
  private sims: SimPatient[]
  private listeners = new Set<(m: DashboardMessage) => void>()
  private now: () => number
  private random: () => number
  private startedAt: number
  private nextEpisodeAt: number
  private rotation = 0
  private elapsedTicks = 0
  private opts: Required<Pick<MockOptions, 'tickMs' | 'latencyMs' | 'backfillS'>>

  constructor(options: MockOptions = {}) {
    this.now = options.now ?? Date.now
    this.random = options.random ?? Math.random
    this.opts = { tickMs: options.tickMs ?? 1000, latencyMs: options.latencyMs ?? 150, backfillS: options.backfillS ?? 180 }
    this.startedAt = this.now()
    this.nextEpisodeAt = this.startedAt + FIRST_EPISODE_AT_MS

    // Re-base the sample alerts onto "now", keeping their relative gaps, so
    // the open one reads "1 min 35 s ago" instead of "hours ago".
    const newestSample = Math.max(...SEED_ALERTS.map((a) => Date.parse(a.created_at)))
    const shift = this.startedAt - 95_000 - newestSample
    const move = (iso: string | null) => (iso ? new Date(Date.parse(iso) + shift).toISOString() : null)
    this.alerts = SEED_ALERTS.map((a) => ({ ...a, created_at: move(a.created_at)!, acked_at: move(a.acked_at) }))

    const lastSample = new Map<string, number>()
    for (const t of SEED_TICKS) lastSample.set(t.patient_id, t.score)
    this.sims = SEED_PATIENTS.map((patient) => {
      const profile = PROFILES[patient.patient_id] ?? DEFAULT_PROFILE
      const open = this.alerts.some((a) => a.patient_id === patient.patient_id && a.status === 'open')
      return {
        patient,
        profile,
        // A patient with an open sample alert starts high and settles down.
        score: open ? (lastSample.get(patient.patient_id) ?? 7) : profile.base,
        phase: open ? 'falling' : 'baseline',
        step: 0,
        peak: open ? (lastSample.get(patient.patient_id) ?? 7) : 0,
        offlineUntil: 0,
      }
    })
  }

  // ---- demo control (the #/demo page drives one patient by script) ----

  /** Patients whose ticks come from the demo script instead of the simulation. */
  private directed = new Set<string>()

  direct(patientId: string, on: boolean) {
    if (!on) {
      this.directed.delete(patientId)
      return
    }
    this.directed.add(patientId)
    // Start the story clean: close any sample alert still open for this patient.
    const at = new Date(this.now()).toISOString()
    this.alerts = this.alerts.map((a) => {
      if (a.patient_id !== patientId || a.status !== 'open') return a
      this.emit({ type: 'alert_ack', alert_id: a.alert_id, acked_at: at, acked_by: 'Demo reset' })
      return { ...a, status: 'acked', acked_at: at, acked_by: 'Demo reset' }
    })
  }

  injectTick(t: TickMessage) {
    this.emit(t)
  }

  /** What POST /api/events does, in the browser: build the alert and broadcast it. */
  raiseEvent(e: PainEvent): Promise<Alert> {
    return this.later(() => {
      const patient = SEED_PATIENTS.find((p) => p.patient_id === e.patient_id)
      if (!patient) throw new Error(`Unknown patient: ${e.patient_id}`)
      const cues = e.reasons.map((r) => reasonLabel(r).toLowerCase())
      const list = cues.length > 1 ? `${cues.slice(0, -1).join(', ')} and ${cues[cues.length - 1]}` : cues[0] ?? 'pain cues'
      const yes = e.confirmed === 'yes'
      const explanation = `Possible pain: ${list} for ${Math.round(e.duration_s)} seconds. ${yes ? 'Patient confirmed by blinking.' : 'No blink response.'}`
      const alert: Alert = {
        alert_id: uuid(this.random),
        patient_id: e.patient_id,
        created_at: new Date(this.now()).toISOString(),
        score: e.score,
        signals: e.signals,
        reasons: e.reasons,
        duration_s: e.duration_s,
        confirmed: e.confirmed,
        explanation,
        explanation_local: explanation,
        language: patient.language,
        audio_url: null,
        status: 'open',
        acked_at: null,
        acked_by: null,
      }
      this.alerts.push(alert)
      this.emit({ type: 'alert', alert })
      return alert
    })
  }

  private emit(m: DashboardMessage) {
    for (const l of this.listeners) l(m)
  }

  private later<T>(fn: () => T): Promise<T> {
    return new Promise((resolve, reject) =>
      setTimeout(() => {
        try {
          resolve(fn())
        } catch (e) {
          reject(e)
        }
      }, this.opts.latencyMs),
    )
  }

  private openFor(patient_id: string) {
    return this.alerts.some((a) => a.patient_id === patient_id && a.status === 'open')
  }

  /** Pick the next patient (round robin) without an open alert. */
  private startEpisode() {
    for (let i = 0; i < this.sims.length; i++) {
      const sim = this.sims[(this.rotation + i) % this.sims.length]
      if (sim.phase === 'baseline' && !this.openFor(sim.patient.patient_id) && sim.offlineUntil < this.now()) {
        this.rotation = (this.rotation + i + 1) % this.sims.length
        sim.phase = 'rising'
        sim.step = 0
        sim.peak = 7 + this.random() * 1.6
        return
      }
    }
  }

  private advance(sim: SimPatient): Alert | null {
    const jitter = (this.random() - 0.5) * 0.6
    const p = sim.profile
    sim.step += 1
    switch (sim.phase) {
      case 'baseline':
        sim.score = round1(sim.score + (p.base - sim.score) * 0.3 + jitter)
        return null
      case 'rising':
        sim.score = round1(p.base + ((sim.peak - p.base) * sim.step) / RISE_STEPS + jitter * 0.3)
        if (sim.step >= RISE_STEPS) {
          sim.phase = 'holding'
          sim.step = 0
        }
        return null
      case 'holding':
        sim.score = round1(Math.max(6.2, sim.peak + jitter))
        if (sim.step >= HOLD_STEPS) {
          sim.phase = 'falling'
          sim.step = 0
          return this.createAlert(sim, HOLD_STEPS + 2)
        }
        return null
      case 'falling':
        sim.score = round1(sim.peak - ((sim.peak - p.base) * sim.step) / FALL_STEPS + jitter * 0.3)
        if (sim.step >= FALL_STEPS) {
          sim.phase = 'baseline'
          sim.step = 0
        }
        return null
    }
  }

  private createAlert(sim: SimPatient, duration: number): Alert {
    const confirmed: Confirmation = this.random() < 0.6 ? 'yes' : 'no_response'
    const { signals, reasons } = describe(sim)
    const text = buildExplanation(sim.profile, sim.patient.language, duration, confirmed)
    const alert: Alert = {
      alert_id: uuid(this.random),
      patient_id: sim.patient.patient_id,
      created_at: new Date(this.now()).toISOString(),
      score: sim.score,
      signals,
      reasons: reasons.length ? reasons : sim.profile.reasons,
      duration_s: duration,
      confirmed,
      ...text,
      language: sim.patient.language,
      audio_url: null,
      status: 'open',
      acked_at: null,
      acked_by: null,
    }
    this.alerts.push(alert)
    return alert
  }

  private tickMessage(sim: SimPatient, ts: number): TickMessage {
    const { signals, reasons } = describe(sim)
    return { type: 'tick', patient_id: sim.patient.patient_id, ts: new Date(ts).toISOString(), score: sim.score, signals, reasons }
  }

  /** One simulated second. Public so tests can drive the simulation. */
  step(): DashboardMessage[] {
    const t = this.now()
    const out: DashboardMessage[] = []
    this.elapsedTicks += 1

    // No surprise episodes while the demo page is telling its story.
    if (t >= this.nextEpisodeAt && this.directed.size === 0) {
      this.startEpisode()
      this.nextEpisodeAt = t + EPISODE_EVERY_MS
    }

    // Bed 4's phone loses Wi-Fi for 8 s, 25 s after start and every 2.5 min.
    const icu = this.sims.find((s) => s.patient.patient_id === 'bed-04')
    if (icu && icu.phase === 'baseline' && this.elapsedTicks % 150 === 25) {
      icu.offlineUntil = t + 8000
      out.push({ type: 'bedside_status', patient_id: 'bed-04', online: false, ts: new Date(t).toISOString() })
    }

    for (const sim of this.sims) {
      if (this.directed.has(sim.patient.patient_id)) continue // the demo script sends this one
      if (sim.offlineUntil) {
        if (t < sim.offlineUntil) continue
        sim.offlineUntil = 0
        out.push({ type: 'bedside_status', patient_id: sim.patient.patient_id, online: true, ts: new Date(t).toISOString() })
      }
      const alert = this.advance(sim)
      out.push(this.tickMessage(sim, t))
      if (alert) out.push({ type: 'alert', alert })
    }
    return out
  }

  private backfill(): DashboardMessage[] {
    const out: DashboardMessage[] = []
    const t0 = this.now()
    for (const sim of this.sims) {
      const saved = sim.score
      for (let i = this.opts.backfillS; i > 0; i--) {
        const s = { ...sim, score: round1(sim.profile.base + (this.random() - 0.5) * 0.8) }
        // The patient with the sample alert climbs over the last 20 s.
        if (sim.phase === 'falling' && i <= 20) s.score = round1(sim.profile.base + ((saved - sim.profile.base) * (20 - i)) / 20)
        out.push(this.tickMessage(s, t0 - i * 1000))
      }
      sim.score = saved
    }
    return out
  }

  connect(onMessage: (m: DashboardMessage) => void, onState: (s: ConnectionState) => void): () => void {
    this.listeners.add(onMessage)
    onState({ kind: 'mock' })
    onMessage({
      type: 'snapshot',
      patients: SEED_PATIENTS,
      open_alerts: this.alerts.filter((a) => a.status === 'open'),
      bedsides: this.sims.map((s) => ({
        patient_id: s.patient.patient_id,
        online: !s.offlineUntil,
        last_tick: null, // the backfill below sends recent ticks right after
      })),
    })
    for (const m of this.backfill()) onMessage(m)
    const timer = setInterval(() => {
      for (const m of this.step()) this.emit(m)
    }, this.opts.tickMs)
    return () => {
      clearInterval(timer)
      this.listeners.delete(onMessage)
    }
  }

  getPatients() {
    return this.later(() => SEED_PATIENTS)
  }

  getAlerts(params: { patient_id?: string; limit?: number } = {}) {
    return this.later(() =>
      this.alerts
        .filter((a) => !params.patient_id || a.patient_id === params.patient_id)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, params.limit ?? 50),
    )
  }

  ack(alertId: string, ackedBy: string) {
    return this.later(() => {
      const i = this.alerts.findIndex((a) => a.alert_id === alertId)
      if (i < 0) throw new Error('Alert not found')
      const current = this.alerts[i]
      if (current.status === 'acked') return current
      const acked: Alert = { ...current, status: 'acked', acked_at: new Date(this.now()).toISOString(), acked_by: ackedBy }
      this.alerts[i] = acked
      this.emit({ type: 'alert_ack', alert_id: alertId, acked_at: acked.acked_at!, acked_by: ackedBy })
      return acked
    })
  }

  getHandover(patientId: string, hours = 12): Promise<Handover> {
    return this.later(() => {
      const patient = SEED_PATIENTS.find((p) => p.patient_id === patientId)
      if (!patient) throw new Error(`Unknown patient: ${patientId}`)
      const since = this.now() - hours * 3600_000
      const rows = this.alerts.filter((a) => a.patient_id === patientId && Date.parse(a.created_at) >= since)
      const responses = rows
        .filter((a) => a.acked_at)
        .map((a) => (Date.parse(a.acked_at!) - Date.parse(a.created_at)) / 1000)
        .sort((x, y) => x - y)
      const median = responses.length ? Math.round(responses[Math.floor(responses.length / 2)]) : null
      const stats = {
        alerts: rows.length,
        confirmed: rows.filter((a) => a.confirmed === 'yes').length,
        open: rows.filter((a) => a.status === 'open').length,
        median_response_s: median,
      }
      const summary = `${patient.name}: ${stats.alerts} pain alerts in the last ${hours} hours, ${stats.confirmed} confirmed by blinking, ${stats.open} still open. Median response time: ${median === null ? 'none yet' : `${median} seconds`}.`
      return {
        patient_id: patientId,
        generated_at: new Date(this.now()).toISOString(),
        hours,
        summary,
        summary_local: summary,
        language: patient.language,
        source: 'template' as const,
        stats,
      }
    })
  }

  audioSrc(audioUrl: string) {
    return audioUrl
  }
}
