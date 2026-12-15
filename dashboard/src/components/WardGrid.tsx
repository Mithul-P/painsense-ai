import { ChevronRight } from 'lucide-react'
import { demoHref } from '../hooks/useHashRoute'
import { responseTime, since } from '../lib/time'
import type { WardState } from '../state/ward'
import { openAlertFor } from '../state/ward'
import type { Alert, Patient } from '../types'
import { AlertPanel } from './AlertPanel'
import { PatientCard } from './PatientCard'
import { WardHero } from './WardHero'

interface Props {
  state: WardState
  open: Alert[]
  acked: Alert[]
  patientFor: (id: string) => Patient | undefined
  now: number
  onAck: (alertId: string, ackedBy: string) => Promise<unknown>
}

// The ward screen, laid out like a streaming app's home: the featured alert
// on top, then any other patients waiting, then every bed in a fixed order
// ("Watching now"), then what was handled recently. Beds never reorder when
// scores change; the alerting one stands out by its coral frame instead.
export function WardGrid({ state, open, acked, patientFor, now, onAck }: Props) {
  const others = open.slice(1)
  return (
    <div className="flex flex-col gap-14">
      {/* Screen readers hear new alerts as they arrive. */}
      <div aria-live="assertive" className="sr-only">
        {open.length ? `${open.length} open pain alert${open.length > 1 ? 's' : ''}. Oldest: ${patientFor(open[0].patient_id)?.name ?? open[0].patient_id}` : ''}
      </div>

      <WardHero open={open} patientFor={patientFor} patientCount={state.order.length} calmReasons={[]} now={now} onAck={onAck} />

      {others.length > 0 && (
        <section aria-labelledby="waiting-title" className="flex flex-col gap-4">
          <h2 id="waiting-title" className="text-xl leading-7">
            Also waiting
          </h2>
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {others.map((a) => (
              <AlertPanel key={a.alert_id} alert={a} patient={patientFor(a.patient_id)} now={now} onAck={onAck} />
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="ward-title" className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="ward-title" className="text-xl leading-7">
            Watching now <span className="ml-1 text-sm text-muted">{state.order.length}</span>
          </h2>
          <a href={demoHref} className="inline-flex items-center gap-1 text-sm text-accent-text underline-offset-4 hover:underline">
            Watch the demo <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
          </a>
        </div>
        {!state.ready && state.order.length === 0 ? (
          <p className="rounded-xl bg-card p-5 text-secondary ring-1 ring-line">Waiting for the ward list from the backend</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-5 gap-y-8">
            {/* Cards rise in once, a little after each other, when the ward loads. */}
            {state.order.map((id, i) => (
              <div key={id} className="animate-enter" style={{ '--i': i } as React.CSSProperties}>
                <PatientCard live={state.patients[id]} alert={openAlertFor(state, id)} now={now} />
              </div>
            ))}
          </div>
        )}
      </section>

      {acked.length > 0 && (
        <section aria-labelledby="acked-title" className="flex flex-col gap-4">
          <h2 id="acked-title" className="text-xl leading-7">
            Recently handled
          </h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
            {acked.map((a, i) => (
              <li key={a.alert_id} className="animate-enter rounded-xl bg-card p-4 ring-1 ring-line" style={{ '--i': i } as React.CSSProperties}>
                <p className="truncate text-[15px] font-medium">{patientFor(a.patient_id)?.name ?? a.patient_id}</p>
                <p className="mt-0.5 truncate text-xs text-muted">
                  {a.acked_by} · {a.acked_at ? `${since(a.acked_at, now)} ago` : ''}
                </p>
                <p className="mt-3 text-xs text-secondary">
                  Answered in <span className="text-primary tabular-nums">{responseTime(a.created_at, a.acked_at)}</span>
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
