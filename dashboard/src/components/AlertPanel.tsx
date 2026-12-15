import { Eye, EyeOff, Loader, Sparkles } from 'lucide-react'
import { patientHref } from '../hooks/useHashRoute'
import { formatScore } from '../lib/bands'
import { CONFIRMATION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import { since } from '../lib/time'
import type { Alert, Confirmation, Patient } from '../types'
import { AckControl } from './AckControl'
import { Reasons } from './Reasons'
import { isWish } from '../state/ward'
import { RequestCard } from './RequestCard'
import { SignalBars } from './SignalBars'

interface Props {
  alert: Alert
  patient?: Patient
  now: number
  onAck: (alertId: string, ackedBy: string) => Promise<unknown>
}

const ANSWER_ICON: Record<Confirmation, typeof Eye> = { yes: Eye, no: EyeOff, no_response: EyeOff, pending: Loader }

// One alert, in the order a nurse needs it: where to go, who it is, what was
// seen, one button. The evidence behind the alert comes after the button.
export function AlertPanel({ alert, patient, now, onAck }: Props) {
  const name = patient?.name ?? alert.patient_id
  const showLocal = alert.language !== 'en' && alert.explanation_local && alert.explanation_local !== alert.explanation
  // Water or the toilet is a wish, not an emergency: it gets the calm colour. Pain stays red.
  const urgent = !isWish(alert)
  const AnswerIcon = ANSWER_ICON[alert.confirmed]

  return (
    <article aria-labelledby={`alert-${alert.alert_id}`} className={`animate-enter overflow-hidden rounded-2xl bg-card ring-[3px] ${urgent ? 'ring-pain' : 'ring-bar'}`}>
      {alert.practice && (
        <p className="bg-raised px-5 py-2 text-[15px] font-semibold">Practice alert. Somebody pressed "Try the alert" on the phone.</p>
      )}
      <header className={`flex items-start justify-between gap-4 px-5 py-4 ${urgent ? 'bg-pain text-on-pain' : 'bg-bar text-on-bar'}`}>
        <div className="min-w-0">
          <p className="text-[26px] leading-8 font-semibold">{patient?.bed ?? 'Unknown bed'}</p>
          <h3 id={`alert-${alert.alert_id}`} className="text-lg leading-7">
            {name}
            {alert.request && ' asked for help'}
          </h3>
        </div>
        <p className="shrink-0 text-right">
          <span className="block text-sm leading-5">Waiting</span>
          <span className="block text-xl leading-7 font-semibold tabular-nums">{since(alert.created_at, now)}</span>
        </p>
      </header>

      <div className="flex flex-col gap-5 p-5">
        {alert.request && <RequestCard request={alert.request} />}
        {/* Keyed on the text so Gemini's wording fades in instead of jumping. */}
        <div key={alert.explanation} className="flex animate-enter flex-col gap-2">
          <p className="text-lg leading-7 text-primary">{alert.explanation}</p>
          {showLocal && (
            <p lang={alert.language} className="text-base leading-7 text-secondary">
              <span className="sr-only">{LANGUAGE_LABEL[alert.language]}: </span>
              {alert.explanation_local}
            </p>
          )}
          {!alert.request && (
            <p className={`flex items-center gap-2 text-[15px] ${alert.confirmed === 'yes' ? 'font-semibold text-pain-text' : 'text-secondary'}`}>
              <AnswerIcon size={18} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              {CONFIRMATION_LABEL[alert.confirmed]}
            </p>
          )}
          {alert.explanation_source === 'gemini' && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Sparkles size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              Reason written by Gemini
            </p>
          )}
        </div>

        <AckControl patientName={name} onAck={(who) => onAck(alert.alert_id, who)} />

        {!alert.request && (
        <section aria-label="Why this alert was raised" className="flex flex-col gap-3 border-t border-line pt-4">
          <p className="flex items-baseline justify-between gap-3">
            <span className="font-semibold">Why</span>
            <span className="text-[15px] text-secondary">
              Pain score <span className="font-semibold text-primary tabular-nums">{formatScore(alert.score)}</span>, for {alert.duration_s} s in total
            </span>
          </p>
          <SignalBars signals={alert.signals} />
          <Reasons codes={alert.reasons} empty="No single sign stood out" />
        </section>
        )}

        <a href={patientHref(alert.patient_id)} className="self-start text-[15px] font-medium text-accent-text underline-offset-4 hover:underline">
          Open {name}'s history
        </a>
      </div>
    </article>
  )
}
