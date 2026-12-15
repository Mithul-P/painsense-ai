// TypeScript mirror of shared/CONTRACT.md. Field names stay snake_case so a
// message from the backend can be used as-is, with no renaming layer that
// could drift from the contract.

export type Language = 'en' | 'ta' | 'hi'
export type Condition = 'stroke' | 'dementia' | 'autism' | 'icu' | 'other'
export type Confirmation = 'yes' | 'no' | 'no_response' | 'pending'
/** What the caregiver found at the bedside. */
export type Outcome = 'real_pain' | 'false_alarm'
export type AlertStatus = 'open' | 'acked'

export type ReasonCode =
  | 'brow_lowering'
  | 'eye_tightening'
  | 'nose_wrinkle'
  | 'lip_raise'
  | 'mouth_open_tense'
  | 'restlessness'
  | 'guarding'
  | 'rocking'
  | 'groaning'
  | 'crying'
  | 'screaming'
  | 'heavy_breathing'

/** ISO 8601 UTC timestamp, e.g. "2026-12-15T21:04:05.123Z". */
export type Timestamp = string

export interface Patient {
  patient_id: string
  name: string
  bed: string
  language: Language
  condition: Condition
}

export interface Signals {
  face: number
  body: number
  sound: number
}

/** Which senses the phone could use. A signal of 0 may just mean "not visible". */
export type Available = Record<keyof Signals, boolean>

export interface Alert {
  alert_id: string
  patient_id: string
  created_at: Timestamp
  score: number
  signals: Signals
  reasons: ReasonCode[]
  duration_s: number
  confirmed: Confirmation
  explanation: string
  explanation_local: string
  /** "template" when sent; "gemini" after an alert_explanation upgrade. Optional on input. */
  explanation_source?: 'gemini' | 'template'
  language: Language
  audio_url: string | null
  status: AlertStatus
  acked_at: Timestamp | null
  acked_by: string | null
  outcome: Outcome | null
  outcome_at: Timestamp | null
  /** Made with the "Try the alert" button on the phone, not by a patient. */
  practice?: boolean
  /** Set when the patient asked for something on the help board. Then nothing was detected. */
  request?: CareRequest | null
}

export type Need = 'water' | 'position' | 'pain' | 'temperature' | 'toilet' | 'nurse' | 'hand'
export type Place = 'head' | 'chest' | 'belly' | 'arms' | 'legs' | 'back' | 'unsure'
export interface CareRequest {
  need: Need
  place: Place | null
}

// ---- WebSocket /ws/dashboard messages ----

/** One entry per patient in the snapshot: is a phone online, and its latest tick. */
export interface BedsideEntry {
  patient_id: string
  online: boolean
  last_tick: TickMessage | null
}

export interface SnapshotMessage {
  type: 'snapshot'
  patients: Patient[]
  open_alerts: Alert[]
  bedsides: BedsideEntry[]
}

/** A patient was added or replaced through POST /api/patients. */
export interface PatientMessage {
  type: 'patient'
  patient: Patient
}

export interface TickMessage {
  type: 'tick'
  patient_id: string
  ts: Timestamp
  score: number
  signals: Signals
  reasons: ReasonCode[]
  /** Missing means all three senses work. */
  available?: Available
}

export interface AlertMessage {
  type: 'alert'
  alert: Alert
}

/** The patient answered, or a caregiver recorded the outcome. */
export interface AlertUpdateMessage {
  type: 'alert_update'
  alert: Alert
}

export interface AlertAckMessage {
  type: 'alert_ack'
  alert_id: string
  acked_at: Timestamp
  acked_by: string
}

/** Gemini's wording replaced an alert's template sentence. Update text only: no new sound. */
export interface AlertExplanationMessage {
  type: 'alert_explanation'
  alert_id: string
  explanation: string
  explanation_local: string
  explanation_source: 'gemini'
}

export interface BedsideStatusMessage {
  type: 'bedside_status'
  patient_id: string
  online: boolean
  ts: Timestamp
}

export type DashboardMessage =
  | SnapshotMessage
  | TickMessage
  | AlertMessage
  | AlertUpdateMessage
  | AlertAckMessage
  | AlertExplanationMessage
  | PatientMessage
  | BedsideStatusMessage

// ---- REST ----

export interface AckRequest {
  acked_by: string
}

export interface OutcomeRequest {
  outcome: Outcome
}

export interface HealthResponse {
  ok: boolean
  gemini: boolean
  elevenlabs: boolean
  firebase: boolean
}

/** Shift-handover note for one patient (GET /api/patients/{id}/handover). */
export interface Handover {
  patient_id: string
  generated_at: Timestamp
  hours: number
  summary: string
  summary_local: string
  language: Language
  source: 'gemini' | 'template'
  stats: { alerts: number; confirmed: number; open: number; median_response_s: number | null }
}

/** Backend -> bedside phone after an acknowledgement (the demo listens as the phone). */
export interface HelpComingMessage {
  type: 'help_coming'
  patient_id: string
  alert_id: string
  acked_by: string
  language: Language
  text: string
  audio_url: string | null
  ts: Timestamp
}
