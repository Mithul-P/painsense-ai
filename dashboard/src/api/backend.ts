import type { Alert, DashboardMessage, Outcome, Patient } from '../types'

// What the UI needs from "a backend". Two implementations exist:
//   LiveBackend  - talks to FastAPI over WebSocket + REST (api/live.ts)
//   MockBackend  - simulates a ward in the browser (mock/mockBackend.ts)

export type ConnectionState =
  | { kind: 'connecting' }
  | { kind: 'live' }
  | { kind: 'reconnecting'; attempt: number; retryAt: number }
  | { kind: 'mock' }

export interface Backend {
  /** Start streaming messages. Returns a function that stops the stream. */
  connect(onMessage: (m: DashboardMessage) => void, onState: (s: ConnectionState) => void): () => void
  getPatients(): Promise<Patient[]>
  getAlerts(params?: { patient_id?: string; limit?: number }): Promise<Alert[]>
  ack(alertId: string, ackedBy: string): Promise<Alert>
  /** Was it real pain or a false alarm? Calling it again corrects the answer. */
  outcome(alertId: string, outcome: Outcome): Promise<Alert>
  /** Absolute URL for an alert's audio_url. */
  audioSrc(audioUrl: string): string
}
