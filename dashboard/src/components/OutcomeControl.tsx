import { useState } from 'react'
import { OUTCOME_LABEL } from '../lib/labels'
import type { Outcome } from '../types'
import { Button } from './Button'

interface Props {
  patientName: string
  onOutcome: (outcome: Outcome) => Promise<unknown>
  size?: 'sm' | 'md'
}

// After the visit: was it real pain? Two buttons, nothing to type. The answers
// show how far the alerts can be trusted, and are what the AI can learn from.
export function OutcomeControl({ patientName, onOutcome, size = 'md' }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const send = async (outcome: Outcome) => {
    setBusy(true)
    setError(null)
    try {
      await onOutcome(outcome)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error')
    }
    setBusy(false)
  }

  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        {(['real_pain', 'false_alarm'] as const).map((outcome) => (
          <Button
            key={outcome}
            kind="secondary"
            size={size}
            disabled={busy}
            onClick={() => void send(outcome)}
            aria-label={`${OUTCOME_LABEL[outcome]}, ${patientName}`}
          >
            {OUTCOME_LABEL[outcome]}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[15px] font-medium text-pain-text">
          Not saved: {error}. Try again.
        </p>
      )}
    </div>
  )
}
