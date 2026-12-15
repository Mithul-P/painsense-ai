import { BellRing } from 'lucide-react'
import { patientHref } from '../hooks/useHashRoute'
import { CONDITION_LABEL, NEED_LABEL } from '../lib/labels'
import { since } from '../lib/time'
import { isWish, connectivity, type PatientLive } from '../state/ward'
import type { Alert } from '../types'
import { BedsideStatus } from './BedsideStatus'
import { MissingSenses, nothingSensed } from './MissingSenses'
import { Reasons } from './Reasons'
import { RisingNote } from './RisingNote'
import { isRising } from '../lib/trend'
import { ScoreGauge } from './ScoreGauge'
import { Sparkline } from './Sparkline'

interface Props {
  live: PatientLive
  alert?: Alert
  now: number
}

// One bed on the ward. The whole card opens the patient's page. With an open
// alert it gets a solid red top and frame, so it is found at a glance.
export function PatientCard({ live, alert, now }: Props) {
  const { patient, lastTick } = live
  const status = connectivity(live, now)
  const old = status === 'offline' || status === 'stale'
  const available = lastTick?.available

  return (
    <a
      href={patientHref(patient.patient_id)}
      aria-label={`${patient.name}, ${patient.bed}${alert ? alert.request ? ', asked for help' : ', open pain alert' : ''}. Open details`}
      className={`flex flex-col overflow-hidden rounded-2xl bg-card transition-shadow duration-150 ${
        alert ? `ring-[3px] ${isWish(alert) ? 'ring-bar' : 'ring-pain'}` : 'ring-1 ring-line hover:ring-2 hover:ring-accent-text'
      }`}
    >
      {alert && (
        <p className={`flex items-center justify-between gap-3 px-5 py-2 text-[15px] font-semibold ${isWish(alert) ? 'bg-bar text-on-bar' : 'bg-pain text-on-pain'}`}>
          <span className="inline-flex items-center gap-2">
            <BellRing size={18} strokeWidth={2} aria-hidden="true" /> {alert.request?.need === 'hand' ? 'Hand raised' : alert.request ? `Asks: ${NEED_LABEL[alert.request.need]}` : 'Needs help'}
          </span>
          <span className="tabular-nums">{since(alert.created_at, now)}</span>
        </p>
      )}

      <div className="flex flex-1 flex-col gap-4 p-5">
        <div>
          <h3 className="truncate text-xl leading-7 font-semibold">{patient.name}</h3>
          <p className="text-[15px] text-secondary">
            {patient.bed} · {CONDITION_LABEL[patient.condition]}
          </p>
        </div>

        <div className={old ? 'opacity-45' : undefined}>
          <ScoreGauge score={lastTick && !nothingSensed(available) ? lastTick.score : null} />
          <div className="mt-4">
            <Sparkline points={live.history} now={now} />
            <p className="mt-1 flex justify-between text-[13px] leading-4 text-muted" aria-hidden="true">
              <span>10 min ago</span>
              <span>now</span>
            </p>
          </div>
        </div>

        <div className="flex min-h-8 flex-col gap-2">
          {!old && !alert && isRising(live.history, now) && <RisingNote />}
          {!old && <MissingSenses available={available} /> /* an old reading says nothing about now */}
          {!nothingSensed(available) && <Reasons codes={lastTick?.reasons ?? []} empty={lastTick ? 'No signs of pain' : 'No readings yet'} />}
        </div>

        <div className="mt-auto border-t border-line pt-3">
          <BedsideStatus status={status} lastTickAt={lastTick?.ts ?? null} now={now} />
        </div>
      </div>
    </a>
  )
}
