import { describe, expect, it } from 'vitest'
import { DemoRun, fuse, type Frame } from './engine'
import { SCENARIOS } from './scenarios'

const byId = (id: string) => SCENARIOS.find((s) => s.id === id)!
const fixed = () => new Date('2026-12-15T21:04:00.000Z')

/** Plays until done (acknowledging as soon as the alert is sent), at most `limit` seconds. */
function play(id: string, limit = 200): Frame[] {
  const run = new DemoRun(byId(id), fixed)
  const frames: Frame[] = []
  while (frames.length < limit) {
    const f = run.step()
    frames.push(f)
    if (f.event) run.acknowledged()
    if (f.phase === 'done') break
  }
  return frames
}

describe('fuse', () => {
  it('matches the bedside formula, with and without a face', () => {
    expect(fuse({ face: 1, body: 1, sound: 1 }, true)).toBeCloseTo(10)
    expect(fuse({ face: 0, body: 1, sound: 0 }, true)).toBeCloseTo(2.5)
    expect(fuse({ face: 0, body: 1, sound: 1 }, false)).toBeCloseTo(10)
  })
})

describe('scenario: pain, noticed and confirmed', () => {
  const frames = play('confirmed')
  const events = frames.filter((f) => f.event)

  it('sends exactly one pain event, confirmed by two blinks', () => {
    expect(events).toHaveLength(1)
    const e = events[0].event!
    expect(e.confirmed).toBe('yes')
    expect(e.patient_id).toBe('bed-01')
    expect(e.score).toBeGreaterThanOrEqual(6)
    expect(e.duration_s).toBeGreaterThanOrEqual(10)
    expect(new Set(e.reasons).size).toBe(e.reasons.length)
    expect(e.reasons).toContain('groaning')
  })

  it('only alerts after the smoothed score held at 6 or more for 10 seconds', () => {
    const askStart = frames.findIndex((f) => f.phase === 'asking')
    expect(frames[askStart].heldS).toBeGreaterThanOrEqual(10)
    const window = frames.slice(askStart - 9, askStart + 1)
    expect(window.every((f) => f.smoothed >= 6)).toBe(true)
  })

  it('alerts within about 40 seconds and settles to calm after acknowledgement', () => {
    expect(events[0].t).toBeLessThan(40)
    const last = frames[frames.length - 1]
    expect(last.phase).toBe('done')
    expect(frames[frames.length - 2].smoothed).toBeLessThan(4)
  })
})

describe('scenario: a grimace is not an alarm', () => {
  const frames = play('no-false-alarm')

  it('the raw score crosses 6 but no alert is raised', () => {
    expect(Math.max(...frames.map((f) => f.raw))).toBeGreaterThan(6)
    expect(frames.some((f) => f.event || f.phase === 'asking')).toBe(false)
    expect(frames[frames.length - 1].phase).toBe('done')
  })
})

describe('scenario: face turned away', () => {
  const frames = play('face-away')
  const event = frames.find((f) => f.event)?.event

  it('alerts from body and sound alone, with no blink response', () => {
    expect(event).toBeDefined()
    expect(event!.confirmed).toBe('no_response')
    expect(frames.some((f) => !f.faceVisible)).toBe(true)
    expect(event!.reasons).toEqual(expect.arrayContaining(['rocking', 'crying']))
  })
})
