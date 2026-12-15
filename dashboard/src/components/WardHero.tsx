import { Info } from 'lucide-react'
import { patientHref } from '../hooks/useHashRoute'
import { LANGUAGE_LABEL } from '../lib/labels'
import { since } from '../lib/time'
import type { Alert, Patient } from '../types'
import { AckControl } from './AckControl'
import { FaceMesh } from './FaceMesh'

interface Props {
  open: Alert[]
  patientFor: (id: string) => Patient | undefined
  patientCount: number
  calmReasons: readonly string[]
  now: number
  onAck: (alertId: string, ackedBy: string) => Promise<unknown>
}

// The top of the ward screen, like the featured title on a streaming app.
// With an open alert, the patient waiting longest takes the stage: who, why in
// one or two lines (English and their language), whether they blinked yes, and
// the Acknowledge button. The face drawing on the right lights up what the
// face, sound and movement models saw. With no alert it says so, quietly.
export function WardHero({ open, patientFor, patientCount, calmReasons, now, onAck }: Props) {
  const alert = open[0]

  if (!alert)
    return (
      <section aria-labelledby="hero-title" className="grid items-center gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="animate-enter">
          <p className="text-xs tracking-[0.08em] text-accent-text">ALL CALM</p>
          <h1 id="hero-title" className="mt-3 text-[40px] leading-[1.1] tracking-tight md:text-[48px]">
            No one is waiting for help
          </h1>
          <p className="mt-4 max-w-xl text-[15px] leading-7 text-secondary">
            {patientCount} patients watched by face, sound and movement. PainSense alerts when pain holds for 10 seconds, then asks
            the patient to blink yes.
          </p>
        </div>
        <FaceMesh reasons={calmReasons} className="mx-auto w-full max-w-[340px] opacity-70" />
      </section>
    )

  const patient = patientFor(alert.patient_id)
  const name = patient?.name ?? alert.patient_id
  const first = name.split(' ')[0]
  const confirmed = alert.confirmed === 'yes'
  const showLocal = alert.language !== 'en' && alert.explanation_local && alert.explanation_local !== alert.explanation

  return (
    <section
      key={alert.alert_id}
      aria-labelledby="hero-title"
      className="grid items-center gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
    >
      <div className="animate-enter">
        <p className="text-xs tracking-[0.08em] text-attention-text">
          {(patient?.bed ?? 'UNKNOWN BED').toUpperCase()} · NEEDS HELP · {since(alert.created_at, now).toUpperCase()}
          {open.length > 1 ? ' · WAITING LONGEST' : ''}
        </p>
        <h1 id="hero-title" className="mt-3 text-[40px] leading-[1.1] tracking-tight md:text-[48px]">
          {first} is in pain{confirmed ? ', and blinked yes' : ''}
        </h1>

        {/* Keyed on the text so Gemini's wording fades in when it arrives. */}
        <div key={alert.explanation} className="animate-enter mt-4 max-w-xl">
          <p className="text-[15px] leading-7 text-secondary">
            {alert.explanation} Score {alert.score.toFixed(1)} of 10.
          </p>
          {showLocal && (
            <p lang={alert.language} className="mt-1 text-[15px] leading-7 text-muted">
              <span className="sr-only">{LANGUAGE_LABEL[alert.language]}: </span>
              {alert.explanation_local}
            </p>
          )}
          <p className="mt-2 text-xs text-muted">
            {alert.explanation_source === 'gemini' ? 'Reason written by Gemini' : 'Reason from the checked template'}
          </p>
        </div>

        <div className="mt-6 flex flex-wrap items-start gap-3">
          <div className="w-full max-w-[260px]">
            <AckControl patientName={name} onAck={(who) => onAck(alert.alert_id, who)} />
          </div>
          <a
            href={patientHref(alert.patient_id)}
            className="press inline-flex h-12 items-center gap-2 rounded-[10px] px-4 text-[15px] text-secondary hover:bg-raised hover:text-primary"
          >
            <Info size={18} strokeWidth={1.5} aria-hidden="true" /> More details
          </a>
        </div>
      </div>

      <FaceMesh reasons={alert.reasons} score={alert.score} className="animate-enter mx-auto w-full max-w-[380px]" />
    </section>
  )
}
