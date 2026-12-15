import { describe, expect, it } from 'vitest'
import { RULES } from '../demo/engine'
import { contributions, MODELS } from './models'

describe('fusion contributions', () => {
  it('match the bedside formula: 10 × (0.45 face + 0.25 body + 0.30 sound)', () => {
    const parts = contributions({ face: 0.78, body: 0.4, sound: 0.85 })
    expect(parts.face).toBeCloseTo(3.51)
    expect(parts.body).toBeCloseTo(1.0)
    expect(parts.sound).toBeCloseTo(2.55)
    expect(parts.face + parts.body + parts.sound).toBeCloseTo(7.06)
  })

  it('share the score between body and sound when the face is out of view', () => {
    const parts = contributions({ face: 0.9, body: 0.5, sound: 0.8 }, false)
    expect(parts.face).toBe(0)
    expect(parts.body + parts.sound).toBeCloseTo((10 * (0.25 * 0.5 + 0.3 * 0.8)) / 0.55)
  })

  it('use the same weights as the demo engine and the bedside', () => {
    const w = Object.fromEntries(MODELS.map((m) => [m.source, m.weight]))
    expect(w).toEqual(RULES.weights)
  })
})
