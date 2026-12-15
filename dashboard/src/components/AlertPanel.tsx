import { BellRing, Eye, EyeOff, Timer } from 'lucide-react'
import { useState } from 'react'
import { patientHref } from '../hooks/useHashRoute'
import { formatScore } from '../lib/bands'
import { CONFIRMATION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import type { ReasonSource } from '../lib/reasons'
import { since } from '../lib/time'
import type { Alert, Patient } from '../types'
import { AckControl } from './AckControl'
import { Reasons } from './Reasons'
import { SignalBars } from './SignalBars'

interface Props {
  alert: Alert
  patient?: Patient
  now: number
  onAck: (alertId: string, ackedBy: string) => Promise<unknown>
  waitingLongest?: boolean
}

// The alert itself: who, how bad, why (in English and the patient's
// language), whether the patient confirmed, and how long it has waited.
// Below the reason: what each model saw and how the three made one score.
// Pointing at a model row highlights its cues, and the other way round.
export function AlertPanel({ alert, patient, now, onAck, waitingLongest }: Props) {
  const [focus, setFocus] = useState<ReasonSource | null>(null)
  const name = patient?.name ?? alert.patient_id
  const confirmed = alert.confirmed === 'yes'
  const showLocal = alert.language !== 'en' && alert.explanation_local && alert.explanation_local !== alert.explanation

  return (
    <article
      aria-labelledby={`alert-${alert.alert_id}`}
      className="animate-enter overflow-hidden rounded-2xl bg-card ring-[3px] ring-attention"
    >
      <header className="flex h-11 items-center justify-between gap-3 bg-attention px-5 text-on-attention">
        <span className="inline-flex items-center gap-2 text-[15px] font-medium">
          <BellRing size={18} strokeWidth={2} aria-hidden="true" />
          Pain alert{waitingLongest ? ' · waiting longest' : ''}
        </span>
        <span className="font-mono text-sm tabular-nums" aria-label={`Raised ${since(alert.created_at, now)} ago`}>
          {since(alert.created_at, now)}
        </span>
      </header>

      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 id={`alert-${alert.alert_id}`} className="text-2xl leading-8 font-medium">
              {name}
            </h3>
            <p className="text-[15px] text-secondary">{patient?.bed ?? 'Unknown bed'}</p>
          </div>
          <div className="text-right">
            <p className="text-[32px] leading-9 tracking-tight tabular-nums text-attention-text">
              {formatScore(alert.score)}
              <span className="text-sm text-muted">/10</span>
            </p>
          </div>
        </div>

        {/* Keyed on the text so Gemini's upgrade fades in instead of jumping. */}
        <div key={alert.explanation} className="flex flex-col gap-1 animate-enter">
          <p className="text-base leading-6 text-primary">{alert.explanation}</p>
          {showLocal && (
            <p lang={alert.language} className="text-[15px] leading-6 text-secondary">
              <span className="sr-only">{LANGUAGE_LABEL[alert.language]}: </span>
              {alert.explanation_local}
            </p>
          )}
          <p className="text-xs text-muted">
            {alert.explanation_source === 'gemini' ? 'Reason written by Gemini' : 'Reason from the checked template'}
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-2 text-[13px]">
          <div className="flex items-center gap-2 rounded-lg bg-raised px-3 py-2">
            <dt className="sr-only">Confirmation</dt>
            {confirmed ? (
              <Eye size={16} strokeWidth={1.5} className="shrink-0 text-accent-text" aria-hidden="true" />
            ) : (
              <EyeOff size={16} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden="true" />
            )}
            <dd className={confirmed ? 'text-primary' : 'text-secondary'}>{CONFIRMATION_LABEL[alert.confirmed]}</dd>
          </div>
          <div className="flex items-center gap-2 rounded-lg bg-raised px-3 py-2">
            <dt className="sr-only">Duration</dt>
            <Timer size={16} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden="true" />
            <dd className="text-secondary">Held {alert.duration_s} s above the line</dd>
          </div>
        </dl>

        <Reasons codes={alert.reasons} grouped highlight={focus} onHighlight={setFocus} />

        <SignalBars signals={alert.signals} score={alert.score} highlight={focus} onHighlight={setFocus} />

        <AckControl patientName={name} onAck={(who) => onAck(alert.alert_id, who)} />

        <a href={patientHref(alert.patient_id)} className="self-start text-sm text-accent-text underline-offset-4 hover:underline">
          Open patient history
        </a>
      </div>
    </article>
  )
}
