import { patientHref } from '../hooks/useHashRoute'
import { useTween } from '../hooks/useTween'
import { BAND_LABEL, bandFor, formatScore } from '../lib/bands'
import { CONDITION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import { MODELS } from '../lib/models'
import { reasonLabel } from '../lib/reasons'
import { since } from '../lib/time'
import { connectivity, type PatientLive } from '../state/ward'
import type { Alert } from '../types'
import { BedsideStatus } from './BedsideStatus'
import { SOURCE_ICON } from './SignalBars'

interface Props {
  live: PatientLive
  alert?: Alert
  now: number
}

const BAND_TEXT = { calm: 'text-primary', watch: 'text-watch', pain: 'text-attention-text' } as const
const BAR_FILL = { calm: 'bg-calm', watch: 'bg-watch', pain: 'bg-attention' } as const

// One bed in the "Watching now" row, shaped like a title on a streaming app:
// a panel on top (the live score and what each model sees), the name and one
// muted line below. The whole card links to the patient page. A bed with an
// open alert gets a coral frame and label; nothing else on the row is coral.
// Cards lift a little on hover and never scale.
export function PatientCard({ live, alert, now }: Props) {
  const { patient, lastTick } = live
  const status = connectivity(live, now)
  const quiet = status === 'offline' || status === 'stale'
  const score = lastTick ? lastTick.score : null
  const shown = useTween(score)
  const band = score === null ? 'calm' : bandFor(score)
  const topCue = lastTick?.reasons[0]

  return (
    <a
      href={patientHref(patient.patient_id)}
      aria-label={`${patient.name}, ${patient.bed}${alert ? ', open pain alert' : ''}. Open details`}
      className="group flex flex-col rounded-xl"
    >
      <div
        className={[
          'relative flex h-[148px] flex-col justify-between overflow-hidden rounded-xl bg-card p-4 ring-1',
          'transition-[transform,box-shadow] duration-[var(--dur-enter)] ease-out group-hover:-translate-y-[3px]',
          alert ? 'ring-2 ring-attention' : 'ring-line group-hover:ring-line-strong',
        ].join(' ')}
      >
        <div className="flex items-start justify-between gap-3">
          {alert ? (
            <span className="animate-enter inline-flex h-6 items-center rounded-md bg-attention px-2 text-xs font-medium text-on-attention">
              Needs help · {since(alert.created_at, now)}
            </span>
          ) : (
            <span className={['text-xs', BAND_TEXT[band]].join(' ')}>{score === null ? 'No readings yet' : BAND_LABEL[band]}</span>
          )}
          {lastTick && status === 'online' && <span className="text-[11px] text-muted tabular-nums">{since(lastTick.ts, now)} ago</span>}
        </div>

        <div className={['flex items-end justify-between gap-4 transition-opacity duration-[var(--dur-settle)] ease-out', quiet ? 'opacity-50' : ''].join(' ')}>
          <p className={['text-[40px] leading-none tracking-tight tabular-nums', BAND_TEXT[band]].join(' ')}>
            {shown === null ? '–' : formatScore(shown)}
            <span className="ml-1 text-sm text-muted">/10</span>
          </p>

          <dl className="grid w-[96px] shrink-0 gap-1.5" aria-label="What each model sees">
            {MODELS.map((m) => {
              const Icon = SOURCE_ICON[m.source]
              const v = lastTick ? lastTick.signals[m.source] : 0
              return (
                <div key={m.source} className="grid grid-cols-[14px_minmax(0,1fr)] items-center gap-1.5">
                  <dt className="text-muted">
                    <Icon size={12} strokeWidth={1.75} aria-hidden="true" />
                    <span className="sr-only">{m.name}</span>
                  </dt>
                  <dd className="h-[3px] overflow-hidden rounded-full bg-line">
                    <div className={['bar-fill rounded-full', BAR_FILL[band]].join(' ')} style={{ '--v': v } as React.CSSProperties} />
                    <span className="sr-only">{Math.round(v * 100)}%</span>
                  </dd>
                </div>
              )
            })}
          </dl>
        </div>
      </div>

      <div className="mt-3 min-w-0 px-0.5">
        <h3 className="truncate text-[15px] leading-6 font-medium">{patient.name}</h3>
        <p className="truncate text-xs leading-5 text-muted">
          {CONDITION_LABEL[patient.condition]} · {LANGUAGE_LABEL[patient.language]} · {patient.bed}
        </p>
      </div>
      <div className="mt-1 px-0.5 text-xs">
        {status === 'online' ? (
          <span className="block truncate text-secondary">{topCue ? reasonLabel(topCue) : 'No pain cues'}</span>
        ) : (
          <BedsideStatus status={status} lastTickAt={lastTick?.ts ?? null} now={now} />
        )}
      </div>
    </a>
  )
}
