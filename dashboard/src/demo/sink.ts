import type { Backend } from '../api/backend'
import { BACKEND_URL, wsUrl } from '../lib/config'
import { MockBackend } from '../mock/mockBackend'
import type { Alert, TickMessage } from '../types'
import type { PainEvent } from './engine'

// Where the demo sends what a bedside phone would send.
//  - LiveSink: the real backend, exactly like the bedside page: a WebSocket to
//    /ws/bedside/{patient_id} for ticks and POST /api/events for the alert.
//    Gemini and ElevenLabs then run for real, if their keys are set.
//  - MockSink: the in-browser demo backend, when no backend is running.

export interface DemoSink {
  readonly kind: 'live' | 'mock'
  tick(t: TickMessage): void
  event(e: PainEvent): Promise<Alert>
  close(): void
}

class LiveSink implements DemoSink {
  readonly kind = 'live'
  private ws: WebSocket
  private queue: string[] = []

  constructor(patientId: string) {
    this.ws = new WebSocket(wsUrl(`/ws/bedside/${encodeURIComponent(patientId)}`))
    this.ws.onopen = () => {
      for (const m of this.queue.splice(0)) this.ws.send(m)
    }
  }

  tick(t: TickMessage) {
    const m = JSON.stringify(t)
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(m)
    else if (this.ws.readyState === WebSocket.CONNECTING) this.queue.push(m)
  }

  async event(e: PainEvent): Promise<Alert> {
    const r = await fetch(`${BACKEND_URL}/api/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(e),
    })
    if (!r.ok) throw new Error(`Backend answered ${r.status}`)
    return (await r.json()) as Alert
  }

  close() {
    this.ws.close()
  }
}

class MockSink implements DemoSink {
  readonly kind = 'mock'
  constructor(private mock: MockBackend, private patientId: string) {
    mock.direct(patientId, true)
  }
  tick(t: TickMessage) {
    this.mock.injectTick(t)
  }
  event(e: PainEvent) {
    return this.mock.raiseEvent(e)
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
