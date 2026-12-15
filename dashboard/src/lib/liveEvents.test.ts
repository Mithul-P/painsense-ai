import { describe, expect, it } from 'vitest'
import type { TickMessage } from '../types'
import { changes } from './liveEvents'
import { reasonLabel } from './reasons'

const tick = (score: number, reasons: string[] = [], available?: object) =>
  ({ type: 'tick', patient_id: 'bed-01', ts: '2026-12-15T09:00:00.000Z', score, signals: { face: 0, body: 0, sound: 0 }, reasons, available }) as TickMessage

describe('live analysis', () => {
  it('lists signs that start and stop, and the score band', () => {
    expect(changes(null, tick(1), reasonLabel)).toEqual([])
    expect(changes(tick(1), tick(4.2, ['crying']), reasonLabel)).toEqual(['Crying started', 'Score 4.2, now Watch'])
    expect(changes(tick(4.2, ['crying']), tick(4.4, ['crying']), reasonLabel)).toEqual([])
    expect(changes(tick(6.5, ['crying']), tick(2), reasonLabel)).toEqual(['Crying stopped', 'Score 2.0, now Calm'])
  })
  it('says when the phone can no longer see or hear', () => {
    const all = { face: true, body: true, sound: true }
    expect(changes(tick(0, [], all), tick(0, [], { ...all, sound: false }), reasonLabel)).toEqual(['The phone hears no sound'])
    expect(changes(tick(0, [], { ...all, face: false }), tick(0, [], all), reasonLabel)).toEqual(['The face is in view again'])
  })
})
