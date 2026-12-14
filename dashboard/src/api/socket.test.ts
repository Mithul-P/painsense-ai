import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionState } from './backend'
import { BACKOFF_MAX_MS, backoffDelay, openDashboardSocket } from './socket'

class FakeSocket {
  static all: FakeSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  constructor(public url: string) {
    FakeSocket.all.push(this)
  }
  close() {
    this.closed = true
  }
}

describe('backoffDelay', () => {
  it('doubles from 1 s and caps at 15 s', () => {
    const mid = () => 0.5 // no jitter
    expect([1, 2, 3, 4, 5, 6, 9].map((n) => backoffDelay(n, mid))).toEqual([1000, 2000, 4000, 8000, 15000, 15000, 15000])
  })
  it('jitters within +-20%', () => {
    expect(backoffDelay(1, () => 0)).toBe(800)
    expect(backoffDelay(1, () => 0.999)).toBeLessThanOrEqual(1200)
    expect(backoffDelay(20, () => 0.999)).toBeLessThanOrEqual(BACKOFF_MAX_MS * 1.2)
  })
})

describe('openDashboardSocket', () => {
  beforeEach(() => {
    FakeSocket.all = []
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('reconnects after a drop, reports state, parses messages, and stops cleanly', () => {
    const states: ConnectionState['kind'][] = []
    const messages: unknown[] = []
    const failed: number[] = []
    const stop = openDashboardSocket({
      url: 'ws://x/ws/dashboard',
      onMessage: (m) => messages.push(m),
      onState: (s) => states.push(s.kind),
      onFailedAttempt: (n) => failed.push(n),
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    })

    // First attempt fails before opening: counts as an unreachable attempt.
    FakeSocket.all[0].onclose!()
    expect(failed).toEqual([1])
    vi.advanceTimersByTime(1300)
    expect(FakeSocket.all).toHaveLength(2)

    FakeSocket.all[1].onopen!()
    FakeSocket.all[1].onmessage!({ data: '{"type":"bedside_status","patient_id":"bed-01","online":true,"ts":"2026-12-15T21:04:00Z"}' })
    FakeSocket.all[1].onmessage!({ data: 'not json' })
    expect(messages).toHaveLength(1)

    // A drop after a successful open retries but is not "unreachable".
    FakeSocket.all[1].onclose!()
    expect(failed).toEqual([1])
    vi.advanceTimersByTime(1300)
    expect(FakeSocket.all).toHaveLength(3)

    expect(states).toEqual(['connecting', 'reconnecting', 'reconnecting', 'live', 'reconnecting', 'reconnecting'])

    stop()
    expect(FakeSocket.all[2].closed).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(FakeSocket.all).toHaveLength(3)
  })
})
