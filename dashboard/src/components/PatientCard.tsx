import { BellRing } from 'lucide-react'
import { patientHref } from '../hooks/useHashRoute'
import { CONDITION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import { since } from '../lib/time'
import { connectivity, type PatientLive } from '../state/ward'
import type { Alert } from '../types'
import { BedsideStatus } from './BedsideStatus'
import { Reasons } from './Reasons'
import { ScoreGauge } from './ScoreGauge'

interface Props {
  live: PatientLive
  alert?: Alert
  now: number
}

// One bed on the ward grid. The whole card is a link to the patient's detail
// page. A card with an open alert gets a solid yellow header and a thick
// yellow frame: the only yellow surface on the grid, so it is found at a glance.
export function PatientCard({ live, alert, now }: Props) {
  const { patient, lastTick } = live
  const status = connectivity(live, now)
  const quiet = status === 'offline' || status === 'stale'

  return (
    <a
      href={patientHref(patient.patient_id)}
      aria-label={`${patient.name}, ${patient.bed}${alert ? ', open pain alert' : ''}. Open details`}
      className={[
        'group flex flex-col overflow-hidden rounded-2xl bg-card transition-colors duration-150',
        alert ? 'ring-[3px] ring-attention' : 'ring-1 ring-line hover:ring-line-strong',
      ].join(' ')}
    >
      {alert && (
        <div className="flex h-10 items-center justify-between gap-3 bg-attention px-5 text-on-attention">
          <span className="inline-flex items-center gap-2 text-sm font-semibold">
            <BellRing size={16} strokeWidth={2} aria-hidden="true" /> Pain alert
          </span>
          <span className="font-mono text-sm tabular-nums">{since(alert.created_at, now)}</span>
        </div>
      )}

      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-lg leading-6 font-medium">{patient.name}</h3>
            <p className="text-sm text-secondary">{patient.bed}</p>
          </div>
          <p className="shrink-0 pt-0.5 text-right text-[13px] leading-5 text-muted">
            {CONDITION_LABEL[patient.condition]}
            <br />
            {LANGUAGE_LABEL[patient.language]}
          </p>
        </div>

        <div className={quiet ? 'opacity-50' : undefined}>
          <ScoreGauge score={lastTick ? lastTick.score : null} />
        </div>

        <div className="min-h-[60px]">
          <Reasons codes={lastTick?.reasons ?? []} empty={lastTick ? 'No pain cues' : 'No readings yet'} />
        </div>

        <div className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-3">
          <BedsideStatus status={status} lastTickAt={lastTick?.ts ?? null} now={now} />
          {lastTick && status === 'online' && (
            <span className="font-mono text-xs text-muted tabular-nums" title="Time since last reading">
              {since(lastTick.ts, now)} ago
            </span>
          )}
        </div>
      </div>
    </a>
  )
}
