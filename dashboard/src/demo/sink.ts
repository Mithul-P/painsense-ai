import type { Backend } from '../api/backend'
import { BACKEND_URL, wsUrl } from '../lib/config'
import { MockBackend } from '../mock/mockBackend'
import type { Alert, Confirmation, HelpComingMessage, TickMessage } from '../types'
import type { PainEvent } from './engine'

// Where the demo sends what a bedside phone would send.
//  - LiveSink: the real backend, exactly like the bedside page: a WebSocket to
//    /ws/bedside/{patient_id} for ticks, POST /api/events for the alert, then the patient's answer.
//    Gemini and ElevenLabs then run for real, if their keys are set.
//  - MockSink: the in-browser demo backend, when no backend is running.

export interface DemoSink {
  readonly kind: 'live' | 'mock'
  tick(t: TickMessage): void
  event(e: PainEvent): Promise<Alert>
  /** The patient's answer, after the alert. */
  answer(alertId: string, confirmed: Confirmation): Promise<void>
  /** Messages the backend sends to the phone (help_coming). Only the live sink receives them. */
  onHelpComing: ((m: HelpComingMessage) => void) | null
  close(): void
}

class LiveSink implements DemoSink {
  readonly kind = 'live'
  private ws: WebSocket
  private queue: string[] = []
  onHelpComing: ((m: HelpComingMessage) => void) | null = null

  constructor(patientId: string) {
    this.ws = new WebSocket(wsUrl(`/ws/bedside/${encodeURIComponent(patientId)}`))
    this.ws.onopen = () => {
      for (const m of this.queue.splice(0)) this.ws.send(m)
    }
    this.ws.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data)) as HelpComingMessage
        if (m.type === 'help_coming') this.onHelpComing?.(m)
      } catch {
        /* not JSON: ignore */
      }
    }
  }

  tick(t: TickMessage) {
    const m = JSON.stringify(t)
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(m)
    else if (this.ws.readyState === WebSocket.CONNECTING) this.queue.push(m)
  }

  private async post(path: string, body: unknown): Promise<Alert> {
    const r = await fetch(`${BACKEND_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!r.ok) throw new Error(`Backend answered ${r.status}`)
    return (await r.json()) as Alert
  }

  event(e: PainEvent) {
    return this.post('/api/events', e)
  }

  async answer(alertId: string, confirmed: Confirmation) {
    await this.post(`/api/alerts/${encodeURIComponent(alertId)}/confirmation`, { confirmed })
  }

  close() {
    this.ws.close()
  }
}

class MockSink implements DemoSink {
  readonly kind = 'mock'
  onHelpComing: ((m: HelpComingMessage) => void) | null = null
  constructor(private mock: MockBackend, private patientId: string) {
    mock.direct(patientId, true)
  }
  tick(t: TickMessage) {
    this.mock.injectTick(t)
  }
  event(e: PainEvent) {
    return this.mock.raiseEvent(e)
  }
  answer(alertId: string, confirmed: Confirmation) {
    return this.mock.answerEvent(alertId, confirmed)
  }
  close() {
    this.mock.direct(this.patientId, false)
  }
}

export function createSink(backend: Backend, patientId: string): DemoSink {
  return backend instanceof MockBackend ? new MockSink(backend, patientId) : new LiveSink(patientId)
}

export interface ServiceHealth {
  gemini: boolean
  elevenlabs: boolean
  firebase: boolean
}

/** The bedside question as ElevenLabs audio (a blob URL), or null when the backend has no voice (204). */
export async function fetchPromptAudio(patientId: string): Promise<string | null> {
  try {
    const r = await fetch(`${BACKEND_URL}/api/tts/prompt?patient_id=${encodeURIComponent(patientId)}`)
    if (r.status !== 200) return null
    return URL.createObjectURL(await r.blob())
  } catch {
    return null
  }
}

/** Which AI services the backend has switched on (null = backend not reachable). */
export async function fetchHealth(): Promise<ServiceHealth | null> {
  try {
    const r = await fetch(`${BACKEND_URL}/api/health`)
    if (!r.ok) return null
    const h = (await r.json()) as ServiceHealth
    return { gemini: !!h.gemini, elevenlabs: !!h.elevenlabs, firebase: !!h.firebase }
  } catch {
    return null
  }
}
