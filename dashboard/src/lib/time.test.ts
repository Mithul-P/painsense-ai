import { describe, expect, it } from 'vitest'
import { formatDuration, responseTime } from './time'

describe('time formatting', () => {
  it('formats durations', () => {
    expect(formatDuration(4_200)).toBe('4 s')
    expect(formatDuration(88_000)).toBe('1 min 28 s')
    expect(formatDuration(3_600_000 + 12 * 60_000)).toBe('1 h 12 min')
    expect(formatDuration(-5)).toBe('0 s')
  })

  it('response time is acked_at minus created_at', () => {
    expect(responseTime('2026-12-15T20:41:02.100Z', '2026-12-15T20:42:30.000Z')).toBe('1 min 27 s')
    expect(responseTime('2026-12-15T20:41:02.100Z', null)).toBeNull()
  })
})
