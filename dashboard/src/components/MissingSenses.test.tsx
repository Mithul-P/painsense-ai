import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { missingLabel } from '../lib/labels'
import type { PatientLive, WardState } from '../state/ward'
import { PatientCard } from './PatientCard'
import { SignalBars } from './SignalBars'
import { WardSummary } from './WardSummary'

const now = Date.parse('2026-12-15T21:04:05.000Z')
const card = (available?: { face: boolean; body: boolean; sound: boolean }) =>
  ({
    patient: { patient_id: 'bed-01', name: 'Lakshmi R', bed: 'Ward 3', language: 'ta', condition: 'stroke' },
    online: true,
    lastTick: { type: 'tick', patient_id: 'bed-01', ts: new Date(now).toISOString(), score: 0, signals: { face: 0, body: 0, sound: 0 }, reasons: [], available },
    lastTickAt: now,
    history: [],
  }) as unknown as PatientLive

describe('what the phone cannot see or hear', () => {
  it('is said in plain words', () => {
    expect(missingLabel(undefined)).toBeNull()
    expect(missingLabel({ face: true, body: true, sound: true })).toBeNull()
    expect(missingLabel({ face: false, body: true, sound: true })).toBe('The phone cannot see the face')
    expect(missingLabel({ face: false, body: false, sound: false })).toBe('The phone cannot see the patient or hear any sound')
    expect(missingLabel({ face: true, body: true, sound: false })).toBe('The phone cannot hear any sound')
  })

  it('a missing sense is never shown as 0%', () => {
    render(<SignalBars signals={{ face: 0, body: 0.4, sound: 0 }} available={{ face: false, body: true, sound: false }} />)
    expect(screen.getByText('Not visible')).toBeTruthy()
    expect(screen.getByText('Not heard')).toBeTruthy()
    expect(screen.getByText('40%')).toBeTruthy()
    expect(screen.queryByText('0%')).toBeNull()
  })

  it('a bed nobody can see or hear is not called calm', () => {
    render(<PatientCard live={card({ face: false, body: false, sound: false })} now={now} />)
    expect(screen.getByText('The phone cannot see the patient or hear any sound')).toBeTruthy()
    expect(screen.queryByText('No signs of pain')).toBeNull()
    expect(screen.queryByText('Calm')).toBeNull()
  })

  it('that bed is still not called calm when its phone loses the connection', () => {
    render(<PatientCard live={{ ...card({ face: false, body: false, sound: false }), online: false }} now={now + 60_000} />)
    expect(screen.queryByText('No signs of pain')).toBeNull()
    expect(screen.queryByText('Calm')).toBeNull()
    expect(screen.queryByText('The phone cannot see the patient or hear any sound')).toBeNull()
  })

  it('the ward count says that bed is not being watched', () => {
    const state = { patients: { 'bed-01': card({ face: false, body: false, sound: false }) }, order: ['bed-01'], alerts: {}, ready: true } as unknown as WardState
    const { container } = render(<WardSummary state={state} open={[]} now={now} />)
    expect(container.textContent).toContain('0 calm')
    expect(container.textContent).toContain('1 not being watched')
  })

  it('a phone that senses everything, or an older phone, looks as before', () => {
    render(<PatientCard live={card()} now={now} />)
    expect(screen.getByText('No signs of pain')).toBeTruthy()
  })
})
