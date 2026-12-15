import { describe, expect, it } from 'vitest'
import { isRising } from './trend'

const now = 1_000_000
const line = (score: (secondsAgo: number) => number, seconds = 150) =>
  Array.from({ length: seconds }, (_, i) => ({ t: now - (seconds - 1 - i) * 1000, score: score(seconds - 1 - i) }))

describe('early warning', () => {
  it('notices a score that climbs slowly', () => {
    expect(isRising(line((ago) => 4.5 - ago / 40), now)).toBe(true)
  })
  it('stays quiet when the score is steady, falling, low, short, or already at the alert level', () => {
    expect(isRising(line(() => 4), now)).toBe(false)
    expect(isRising(line((ago) => 2 + ago / 40), now)).toBe(false)
    expect(isRising(line((ago) => Math.max(0, 2.5 - ago / 40)), now)).toBe(false)
    expect(isRising(line((ago) => 4.5 - ago / 40, 60), now)).toBe(false)
    expect(isRising(line((ago) => 8 - ago / 40), now)).toBe(false)
  })
})
