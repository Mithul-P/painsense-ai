import { CircleCheck } from 'lucide-react'
import { responseTime, since } from '../lib/time'
import type { Alert, Patient } from '../types'
import { AlertPanel } from './AlertPanel'

interface Props {
  open: Alert[]
  acked: Alert[]
  patientFor: (id: string) => Patient | undefined
  now: number
  caregiverName?: string
  onAck: (alertId: string, ackedBy: string) => Promise<unknown>
}

// Right-hand column: every open alert, oldest first (the patient waiting
// longest is handled first), then the last few acknowledgements so the next
// nurse can see what was already dealt with.
export function AlertQueue({ open, acked, patientFor, now, onAck, caregiverName }: Props) {
  return (
    <section aria-labelledby="queue-title" className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between">
        <h2 id="queue-title" className="text-lg leading-6 font-medium">
          Care review queue
        </h2>
        <span className="font-mono text-sm text-secondary tabular-nums">{open.length}</span>
      </div>

      {/* Screen readers hear new alerts as they arrive. */}
      <div aria-live="assertive" className="sr-only">
        {open.length ? `${open.length} open care request${open.length > 1 ? 's' : ''}. Oldest: ${patientFor(open[0].patient_id)?.name ?? open[0].patient_id}` : ''}
      </div>

      {open.length === 0 ? (
        <div className="flex items-center gap-3 rounded-2xl bg-card p-5 ring-1 ring-line">
          <CircleCheck size={18} strokeWidth={1.5} className="text-secondary" aria-hidden="true" />
          <p className="text-[15px] text-secondary">No care requests awaiting review</p>
        </div>
      ) : (
        open.map((a, i) => (
          <AlertPanel
            key={a.alert_id}
            alert={a}
            patient={patientFor(a.patient_id)}
            now={now}
            onAck={onAck}
            caregiverName={caregiverName}
            waitingLongest={open.length > 1 && i === 0}
          />
        ))
      )}

      {acked.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-sm text-secondary">Recently reviewed</h3>
          <ul className="divide-y divide-line rounded-2xl bg-card ring-1 ring-line">
            {acked.map((a) => (
              <li key={a.alert_id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="truncate text-primary">{patientFor(a.patient_id)?.name ?? a.patient_id}</p>
                  <p className="truncate text-[13px] text-muted">
                    {a.acked_by} · {a.acked_at ? `${since(a.acked_at, now)} ago` : ''}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-[13px] text-secondary tabular-nums" title="Response time">
                  {responseTime(a.created_at, a.acked_at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
