import type { Alert, DashboardMessage, Patient, TickMessage } from '../types'

// The whole live picture of the ward, built only from WebSocket messages
// (plus the REST ack response, which is turned into an alert_ack message).

export interface ScorePoint {
  /** epoch ms of the tick */
  t: number
  score: number
}

export interface PatientLive {
  patient: Patient
  /** Most recent tick, or null if none received since the page opened. */
  lastTick: TickMessage | null
  /** true/false from the snapshot's bedsides list or bedside_status (a tick also
   *  implies online); null = not known yet (no snapshot entry received). */
  online: boolean | null
  /** Scores from received ticks, oldest first, trimmed to HISTORY_MS. */
  history: ScorePoint[]
  /** true when a tick arrived for a patient that was not in the snapshot. */
  placeholder?: boolean
}

export interface WardState {
  patients: Record<string, PatientLive>
  /** Patient ids in display order (snapshot order, newcomers appended). */
  order: string[]
  /** Every alert seen this session, open or acked, by alert_id. */
  alerts: Record<string, Alert>
  /** Set once the first snapshot arrives. */
  ready: boolean
}

export const HISTORY_MS = 10 * 60 * 1000

export const initialWardState: WardState = {
  patients: {},
  order: [],
  alerts: {},
  ready: false,
}

export type WardAction =
  | DashboardMessage
  | { type: 'reset' }
  /** Past alerts from GET /api/alerts, so a reloaded page still knows what was handled. */
  | { type: 'history'; alerts: Alert[] }

function placeholderPatient(patient_id: string): Patient {
  return { patient_id, name: patient_id, bed: 'Not registered', language: 'en', condition: 'other' }
}

function emptyLive(patient: Patient, placeholder = false): PatientLive {
  return { patient, lastTick: null, online: null, history: [], ...(placeholder ? { placeholder } : {}) }
}

function ensurePatient(state: WardState, patient_id: string): WardState {
  if (state.patients[patient_id]) return state
  return {
    ...state,
    patients: { ...state.patients, [patient_id]: emptyLive(placeholderPatient(patient_id), true) },
    order: [...state.order, patient_id],
  }
}

function appendHistory(history: ScorePoint[], point: ScorePoint): ScorePoint[] {
  const cutoff = point.t - HISTORY_MS
  const next = history.length && history[history.length - 1].t > point.t
    ? [...history, point].sort((a, b) => a.t - b.t) // out-of-order tick
    : [...history, point]
  let drop = 0
  while (drop < next.length && next[drop].t < cutoff) drop++
  return drop ? next.slice(drop) : next
}

export function wardReducer(state: WardState, action: WardAction): WardState {
  switch (action.type) {
    case 'reset':
      return initialWardState

    case 'snapshot': {
      // The snapshot is the source of truth for who is on the ward and which
      // alerts are open. Live data we already hold (history, last tick) is
      // kept for patients that are still listed, so a reconnect does not
      // wipe the chart.
      const patients: Record<string, PatientLive> = {}
      const bedsides = new Map((action.bedsides ?? []).map((b) => [b.patient_id, b]))
      for (const p of action.patients) {
        const prev = state.patients[p.patient_id]
        let live = prev ? { ...prev, patient: p, placeholder: undefined } : emptyLive(p)
        // The snapshot says whether the phone is online and gives its latest
        // reading, so a reloaded page shows every card's state at once.
        const entry = bedsides.get(p.patient_id)
        if (entry) {
          live = { ...live, online: entry.online }
          const t = entry.last_tick ? Date.parse(entry.last_tick.ts) : NaN
          if (entry.last_tick && (!live.lastTick || Date.parse(live.lastTick.ts) < t)) {
            live = {
              ...live,
              lastTick: entry.last_tick,
              history: Number.isFinite(t) ? appendHistory(live.history, { t, score: entry.last_tick.score }) : live.history,
            }
          }
        }
        patients[p.patient_id] = live
      }
      const alerts: Record<string, Alert> = {}
      // Keep acked alerts we already know (for the "recently acknowledged" list),
      // drop previously-open ones the server no longer reports as open.
      for (const a of Object.values(state.alerts)) if (a.status === 'acked') alerts[a.alert_id] = a
      for (const a of action.open_alerts) alerts[a.alert_id] = a
      return {
        patients,
        order: action.patients.map((p) => p.patient_id),
        alerts,
        ready: true,
      }
    }

    case 'tick': {
      const s = ensurePatient(state, action.patient_id)
      const prev = s.patients[action.patient_id]
      const t = Date.parse(action.ts)
      const isNewer = !prev.lastTick || Date.parse(prev.lastTick.ts) <= t
      return {
        ...s,
        patients: {
          ...s.patients,
          [action.patient_id]: {
            ...prev,
            lastTick: isNewer ? action : prev.lastTick,
            online: isNewer ? true : prev.online,
            history: Number.isFinite(t) ? appendHistory(prev.history, { t, score: action.score }) : prev.history,
          },
        },
      }
    }

    case 'history': {
      // Open alerts come from the snapshot and live messages only.
      const past = action.alerts.filter((a) => a.status === 'acked')
      if (!past.length) return state
      return { ...state, alerts: { ...state.alerts, ...Object.fromEntries(past.map((a) => [a.alert_id, a])) } }
    }

    case 'alert_update':
    case 'alert': {
      const s = ensurePatient(state, action.alert.patient_id)
      return { ...s, alerts: { ...s.alerts, [action.alert.alert_id]: action.alert } }
    }

    case 'alert_ack': {
      const existing = state.alerts[action.alert_id]
      if (!existing) return state
      return {
        ...state,
        alerts: {
          ...state.alerts,
          [action.alert_id]: {
            ...existing,
            status: 'acked',
            acked_at: action.acked_at,
            acked_by: action.acked_by,
          },
        },
      }
    }

    case 'alert_explanation': {
      // Gemini's better wording for an alert we already have. Text only: the
      // status, ack and audio stay as they are.
      const existing = state.alerts[action.alert_id]
      if (!existing) return state
      return {
        ...state,
        alerts: {
          ...state.alerts,
          [action.alert_id]: {
            ...existing,
            explanation: action.explanation,
            explanation_local: action.explanation_local,
            explanation_source: action.explanation_source,
          },
        },
      }
    }

    case 'patient': {
      // Added or replaced patient: update the card, or add a new one at the end.
      const id = action.patient.patient_id
      const prev = state.patients[id]
      return {
        ...state,
        patients: {
          ...state.patients,
          [id]: prev ? { ...prev, patient: action.patient, placeholder: undefined } : emptyLive(action.patient),
        },
        order: prev ? state.order : [...state.order, id],
      }
    }

    case 'bedside_status': {
      const s = ensurePatient(state, action.patient_id)
      const prev = s.patients[action.patient_id]
      return {
        ...s,
        patients: { ...s.patients, [action.patient_id]: { ...prev, online: action.online } },
      }
    }

    default:
      return state
  }
}

// ---- selectors ----

/** Water or the toilet is a wish. Pain and a raised hand go first. */
export const isWish = (a: Alert) => Boolean(a.request && a.request.need !== 'pain' && a.request.need !== 'hand')

/** Open alerts: pain before wishes, and in each the one waiting longest first. */
export function openAlerts(state: WardState): Alert[] {
  return Object.values(state.alerts)
    .filter((a) => a.status === 'open')
    .sort((a, b) => Number(isWish(a)) - Number(isWish(b)) || Date.parse(a.created_at) - Date.parse(b.created_at))
}

const newestAckFirst = (a: Alert, b: Alert) =>
  Date.parse(b.acked_at ?? b.created_at) - Date.parse(a.acked_at ?? a.created_at)

/** Acknowledged alerts, newest acknowledgement first. */
export function recentlyAcked(state: WardState, limit = 5): Alert[] {
  return Object.values(state.alerts)
    .filter((a) => a.status === 'acked')
    .sort(newestAckFirst)
    .slice(0, limit)
}

/** How long after an ack the dashboard keeps asking what the nurse found. */
export const ASK_OUTCOME_MS = 60 * 60 * 1000

/** A nurse went to the bedside, but nobody has said yet whether it was real pain. */
export function awaitingOutcome(state: WardState, now: number): Alert[] {
  return Object.values(state.alerts)
    .filter((a) => a.status === 'acked' && !a.outcome && now - Date.parse(a.acked_at ?? a.created_at) < ASK_OUTCOME_MS)
    .sort(newestAckFirst)
}

export interface AlertStats {
  /** Mean time from alert to "on my way", or null when nothing was acknowledged. */
  avgResponseMs: number | null
  responses: number
  /** Alerts a nurse judged, and how many of those were real pain. */
  judged: number
  real: number
}

export function alertStats(alerts: Alert[]): AlertStats {
  const times = alerts.filter((a) => a.acked_at).map((a) => Date.parse(a.acked_at!) - Date.parse(a.created_at))
  const judged = alerts.filter((a) => a.outcome)
  return {
    avgResponseMs: times.length ? times.reduce((s, x) => s + x, 0) / times.length : null,
    responses: times.length,
    judged: judged.length,
    real: judged.filter((a) => a.outcome === 'real_pain').length,
  }
}

export function openAlertFor(state: WardState, patient_id: string): Alert | undefined {
  return openAlerts(state).find((a) => a.patient_id === patient_id)
}

/** A bedside that sent nothing for this long is shown as "no signal". */
export const STALE_MS = 5000

export type Connectivity = 'online' | 'stale' | 'offline' | 'unknown'

export function connectivity(p: PatientLive, now: number): Connectivity {
  if (p.online === false) return 'offline'
  if (!p.lastTick) return p.online ? 'online' : 'unknown'
  return now - Date.parse(p.lastTick.ts) > STALE_MS ? 'stale' : 'online'
}
