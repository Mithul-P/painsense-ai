import type { DashboardMessage } from '../types'
import type { ConnectionState } from './backend'

// WebSocket client for /ws/dashboard that never gives up: if the connection
// drops (backend restart, Wi-Fi blip) it retries with exponential backoff
// 1 s, 2 s, 4 s ... capped at 15 s, with +-20% jitter so many dashboards do
// not all reconnect in the same instant. A successful open resets the delay.
// The backend sends a fresh snapshot on every connect, so state resyncs.

export const BACKOFF_BASE_MS = 1000
export const BACKOFF_MAX_MS = 15000

export function backoffDelay(attempt: number, random = Math.random): number {
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1))
  const jitter = 1 + (random() * 0.4 - 0.2)
  return Math.round(exp * jitter)
}

export interface SocketOptions {
  url: string
  onMessage: (m: DashboardMessage) => void
  onState: (s: ConnectionState) => void
  /** Called for each failed attempt while the socket has never opened yet. */
  onFailedAttempt?: (attempt: number) => void
  WebSocketImpl?: typeof WebSocket
}

export function openDashboardSocket(opts: SocketOptions): () => void {
  const WS = opts.WebSocketImpl ?? WebSocket
  let ws: WebSocket | null = null
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let everOpened = false

  const connect = () => {
    if (stopped) return
    opts.onState(attempt === 0 ? { kind: 'connecting' } : { kind: 'reconnecting', attempt, retryAt: Date.now() })
    let opened = false
    const sock = new WS(opts.url)
    ws = sock
    sock.onopen = () => {
      opened = true
      everOpened = true
      attempt = 0
      opts.onState({ kind: 'live' })
    }
    sock.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as DashboardMessage
        if (msg && typeof msg === 'object' && 'type' in msg) opts.onMessage(msg)
      } catch {
        // Ignore malformed frames rather than dropping the connection.
      }
    }
    sock.onclose = () => {
      if (ws !== sock || stopped) return
      attempt += 1
      if (!opened && !everOpened) opts.onFailedAttempt?.(attempt)
      const delay = backoffDelay(attempt)
      opts.onState({ kind: 'reconnecting', attempt, retryAt: Date.now() + delay })
      timer = setTimeout(connect, delay)
    }
    // onerror is always followed by onclose, which handles the retry.
  }

  connect()

  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    if (ws) {
      ws.onclose = null
      ws.close()
    }
  }
}
