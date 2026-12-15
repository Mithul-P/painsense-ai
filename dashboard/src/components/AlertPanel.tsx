import { BellRing, Eye, EyeOff, Timer } from 'lucide-react'
import { patientHref } from '../hooks/useHashRoute'
import { formatScore } from '../lib/bands'
import { CONFIRMATION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import { since } from '../lib/time'
import type { Alert, Patient } from '../types'
import { AckControl } from './AckControl'
import { Reasons } from './Reasons'

interface Props {
  alert: Alert
  patient?: Patient
  now: number
  onAck: (alertId: string, ackedBy: string) => Promise<unknown>
  waitingLongest?: boolean
  caregiverName?: string
}

// The alert itself: who, how bad, why (in English and the patient's
// language), whether the patient confirmed, and how long it has waited.
export function AlertPanel({ alert, patient, now, onAck, waitingLongest, caregiverName }: Props) {
  const name = patient?.name ?? alert.patient_id
  const direct = alert.source === 'patient_request'
  const confirmed = alert.confirmed === 'yes'
  const showLocal = alert.language !== 'en' && alert.explanation_local && alert.explanation_local !== alert.explanation

  return (
    <article
      aria-labelledby={`alert-${alert.alert_id}`}
      className="review-card overflow-hidden bg-card"
    >
      <header className="review-card-head">
        <span className="review-card-status">
          <BellRing size={18} strokeWidth={2} aria-hidden="true" />
          <span>{direct ? "Patient assistance request" : "Review requested"}{waitingLongest && <small>Waiting longest</small>}</span>
        </span>
        <span className="review-elapsed font-mono text-sm tabular-nums" aria-label={`Raised ${since(alert.created_at, now)} ago`}>
          {since(alert.created_at, now)}
        </span>
      </header>

      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 id={`alert-${alert.alert_id}`} className="text-2xl leading-8 font-medium">
              {name}
            </h3>
            <p className="text-[15px] text-secondary">{patient?.bed ?? 'Unknown bed'}</p>
          </div>
          {!direct && <div className="text-right">
            <p className="font-mono text-[32px] leading-9 font-medium tabular-nums text-attention-text">
              {formatScore(alert.score)}
              <span className="text-sm text-muted">/10</span>
            </p>
          </div>}
        </div>

        <p className="text-base leading-6 text-primary">{alert.explanation}</p>
        {showLocal && (
          <p lang={alert.language} className="text-[15px] leading-6 text-secondary">
            <span className="sr-only">{LANGUAGE_LABEL[alert.language]}: </span>
            {alert.explanation_local}
          </p>
        )}

        {direct ? <div className="rounded-lg border border-line bg-raised p-3 text-sm"><p className="font-medium">Direct communication · {alert.selection_method === "blink" ? "Blink selection" : alert.selection_method === "assisted" ? "Caregiver-assisted selection" : "Touch selection"}</p>{alert.location && <p className="mt-1 text-secondary">Patient-selected location: {alert.location}</p>}<p className="mt-1 text-secondary">This request is independent of the AI cue score. Check the patient and appropriate care instructions.</p></div> : <><dl className="grid grid-cols-1 gap-2 text-sm">
          <div className="flex items-center gap-2">
            <dt className="sr-only">Confirmation</dt>
            {confirmed ? (
              <Eye size={16} strokeWidth={1.75} className="text-accent-text" aria-hidden="true" />
            ) : (
              <EyeOff size={16} strokeWidth={1.75} className="text-muted" aria-hidden="true" />
            )}
            <dd className={confirmed ? 'font-medium text-primary' : 'text-secondary'}>{CONFIRMATION_LABEL[alert.confirmed]}</dd>
          </div>
          <div className="flex items-center gap-2">
            <dt className="sr-only">Duration</dt>
            <Timer size={16} strokeWidth={1.75} className="text-muted" aria-hidden="true" />
            <dd className="text-secondary">Observation duration: {alert.duration_s} seconds</dd>
          </div>
        </dl>

        <Reasons codes={alert.reasons} />
        <p className="text-sm text-secondary">Assess the patient directly. The observation score and blink response support, but do not replace, clinical assessment.</p></>}

        <AckControl patientName={name} caregiverName={caregiverName} onAck={(who) => onAck(alert.alert_id, who)} />

        <a href={patientHref(alert.patient_id)} className="self-start text-sm text-accent-text underline-offset-4 hover:underline">
          View care record
        </a>
      </div>
    </article>
  )
}
