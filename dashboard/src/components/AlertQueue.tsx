import { OUTCOME_LABEL } from '../lib/labels'
import { responseTime, since } from '../lib/time'
import type { Alert, Outcome, Patient } from '../types'
import { AlertPanel } from './AlertPanel'
import { OutcomeControl } from './OutcomeControl'

interface Props {
  open: Alert[]
  /** A nurse went, but has not said yet what they found. */
  unanswered: Alert[]
  acked: Alert[]
  patientFor: (id: string) => Patient | undefined
  now: number
  onAck: (alertId: string, ackedBy: string) => Promise<unknown>
  onOutcome: (alertId: string, outcome: Outcome) => Promise<unknown>
}

// The nurse's work list, in order: patients waiting (longest first), visits
// that still need one word about what was found, and what is done.
export function AlertQueue({ open, unanswered, acked, patientFor, now, onAck, onOutcome }: Props) {
  const name = (a: Alert) => patientFor(a.patient_id)?.name ?? a.patient_id
  const done = acked.filter((a) => !unanswered.includes(a))
  return (
    <div className="flex flex-col gap-8">
      {/* Screen readers hear new alerts as they arrive. */}
      <div aria-live="assertive" className="sr-only">
        {open.length ? `${open.length} open pain alert${open.length > 1 ? 's' : ''}. Longest wait: ${name(open[0])}` : ''}
      </div>

      <section aria-labelledby="queue-title" className="flex flex-col gap-4">
        <h2 id="queue-title" className="text-xl leading-7 font-semibold">
          {open.length > 1 ? 'Needs help, longest wait first' : 'Needs help'}
        </h2>
        {open.length === 0 ? (
          <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">Nobody right now. A new alert appears here and is read aloud.</p>
        ) : (
          open.map((a) => <AlertPanel key={a.alert_id} alert={a} patient={patientFor(a.patient_id)} now={now} onAck={onAck} />)
        )}
      </section>

      {unanswered.length > 0 && (
        <section aria-labelledby="visit-title" className="flex flex-col gap-4">
          <h2 id="visit-title" className="text-xl leading-7 font-semibold">
            What did you find?
          </h2>
          <ul className="flex flex-col gap-3">
            {unanswered.map((a) => (
              <li key={a.alert_id} className="animate-enter rounded-2xl bg-card p-4 ring-1 ring-line">
                <p className="font-semibold">
                  {name(a)}, {patientFor(a.patient_id)?.bed}
                </p>
                <p className="mb-3 text-[15px] text-secondary">
                  {a.acked_by} went {a.acked_at ? `${since(a.acked_at, now)} ago` : ''}
                </p>
                <OutcomeControl patientName={name(a)} onOutcome={(o) => onOutcome(a.alert_id, o)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {done.length > 0 && (
        <section aria-labelledby="done-title" className="flex flex-col gap-3">
          <h2 id="done-title" className="text-xl leading-7 font-semibold">
            Done
          </h2>
          <ul className="divide-y divide-line rounded-2xl bg-card ring-1 ring-line">
            {done.map((a) => (
              <li key={a.alert_id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{name(a)}</p>
                  <p className="truncate text-sm text-secondary">
                    {a.outcome ? OUTCOME_LABEL[a.outcome] : 'Not recorded'} · {a.acked_by}
                  </p>
                </div>
                <p className="shrink-0 text-right text-sm text-secondary">
                  Answered in
                  <span className="block font-medium text-primary tabular-nums">{responseTime(a.created_at, a.acked_at)}</span>
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
