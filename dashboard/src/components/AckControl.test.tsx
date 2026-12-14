import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Alert, Patient } from '../types'
import { NURSE_KEY } from './AckControl'
import { AlertPanel } from './AlertPanel'

const patient: Patient = { patient_id: 'bed-01', name: 'Lakshmi R', bed: 'Ward 3 · Bed 1', language: 'ta', condition: 'dementia' }
const alert: Alert = {
  alert_id: 'a1',
  patient_id: 'bed-01',
  created_at: '2026-12-15T21:04:15.400Z',
  score: 7.1,
  signals: { face: 0.78, body: 0.4, sound: 0.85 },
  reasons: ['brow_lowering', 'eye_tightening', 'groaning'],
  duration_s: 12,
  confirmed: 'yes',
  explanation: 'Possible pain: grimacing and groaning for 12 seconds. Patient confirmed by blinking.',
  explanation_local: 'சாத்தியமான வலி: 12 விநாடிகள் முகம் சுளித்தல் மற்றும் முனகல்.',
  language: 'ta',
  audio_url: null,
  status: 'open',
  acked_at: null,
  acked_by: null,
}
const now = Date.parse('2026-12-15T21:05:00.400Z')

describe('AlertPanel', () => {
  it('shows patient, score, both explanations, confirmation, cues and age', () => {
    render(<AlertPanel alert={alert} patient={patient} now={now} onAck={vi.fn()} />)
    expect(screen.getByRole('heading', { name: 'Lakshmi R' })).toBeInTheDocument()
    expect(screen.getByText('7.1')).toBeInTheDocument()
    expect(screen.getByText(alert.explanation)).toBeInTheDocument()
    expect(screen.getByText(alert.explanation_local)).toHaveAttribute('lang', 'ta')
    expect(screen.getByText('Patient confirmed by blinking')).toBeInTheDocument()
    expect(screen.getByText('Brows pulled down')).toBeInTheDocument()
    expect(screen.getByText('45 s')).toBeInTheDocument()
  })

  it('says "No response" when the patient did not blink', () => {
    render(<AlertPanel alert={{ ...alert, confirmed: 'no_response' }} patient={patient} now={now} onAck={vi.fn()} />)
    expect(screen.getByText('No response')).toBeInTheDocument()
  })
})

describe('acknowledge flow', () => {
  it('first time: asks for the name, remembers it, and acks with it', async () => {
    const user = userEvent.setup()
    const onAck = vi.fn().mockResolvedValue(undefined)
    render(<AlertPanel alert={alert} patient={patient} now={now} onAck={onAck} />)

    await user.click(screen.getByRole('button', { name: 'Acknowledge alert for Lakshmi R' }))
    const input = screen.getByLabelText('Your name, saved on this device')
    expect(input).toHaveFocus()
    await user.type(input, 'Nurse Priya{Enter}')

    expect(onAck).toHaveBeenCalledWith('a1', 'Nurse Priya')
    expect(JSON.parse(localStorage.getItem(NURSE_KEY)!)).toBe('Nurse Priya')
  })

  it('with a remembered name: one click acks, no question asked', async () => {
    localStorage.setItem(NURSE_KEY, JSON.stringify('Nurse Asha'))
    const user = userEvent.setup()
    const onAck = vi.fn().mockResolvedValue(undefined)
    render(<AlertPanel alert={alert} patient={patient} now={now} onAck={onAck} />)

    expect(screen.getByText(/As Nurse Asha/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Acknowledge alert for Lakshmi R' }))
    expect(onAck).toHaveBeenCalledWith('a1', 'Nurse Asha')
    expect(screen.queryByLabelText('Your name, saved on this device')).not.toBeInTheDocument()
  })

  it('"Change" lets the next shift ack under their own name', async () => {
    localStorage.setItem(NURSE_KEY, JSON.stringify('Nurse Asha'))
    const user = userEvent.setup()
    const onAck = vi.fn().mockResolvedValue(undefined)
    render(<AlertPanel alert={alert} patient={patient} now={now} onAck={onAck} />)

    await user.click(screen.getByRole('button', { name: 'Change' }))
    const input = screen.getByLabelText('Your name, saved on this device')
    await user.clear(input)
    await user.type(input, 'Nurse Ravi')
    await user.click(screen.getByRole('button', { name: 'Acknowledge' }))
    expect(onAck).toHaveBeenCalledWith('a1', 'Nurse Ravi')
    expect(JSON.parse(localStorage.getItem(NURSE_KEY)!)).toBe('Nurse Ravi')
  })

  it('shows the error and lets the nurse try again when the ack fails', async () => {
    localStorage.setItem(NURSE_KEY, JSON.stringify('Nurse Asha'))
    const user = userEvent.setup()
    const onAck = vi.fn().mockRejectedValueOnce(new Error('Alert not found')).mockResolvedValueOnce(undefined)
    render(<AlertPanel alert={alert} patient={patient} now={now} onAck={onAck} />)

    const button = screen.getByRole('button', { name: 'Acknowledge alert for Lakshmi R' })
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not acknowledge: Alert not found')
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)
    expect(onAck).toHaveBeenCalledTimes(2)
  })
})
