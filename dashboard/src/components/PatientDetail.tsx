import { ArrowLeft } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Backend } from '../api/backend'
import { wardHref } from '../hooks/useHashRoute'
import { BAND_LABEL, bandFor, formatScore, PAIN_FROM } from '../lib/bands'
import { CONDITION_LABEL, CONFIRMATION_LABEL, LANGUAGE_LABEL, OUTCOME_LABEL } from '../lib/labels'
import { isRising } from '../lib/trend'
import { clockTime, formatDuration, responseTime } from '../lib/time'
import { alertStats, connectivity, HISTORY_MS, openAlertFor, type WardState } from '../state/ward'
import type { Alert, Outcome } from '../types'
import { AlertPanel } from './AlertPanel'
import { BedsideStatus } from './BedsideStatus'
import { HandoverCard } from './HandoverCard'
import { LiveAnalysis } from './LiveAnalysis'
import { OutcomeControl } from './OutcomeControl'
import { MissingSenses, nothingSensed } from './MissingSenses'
import { Reasons } from './Reasons'
import { ScoreGauge } from './ScoreGauge'
import { PatientAccount } from './PatientAccount'
import { RisingNote } from './RisingNote'
import { SignalBars } from './SignalBars'

interface Props {
  patientId: string
  state: WardState
  backend: Backend
  now: number
  onAck: (alertId: string, ackedBy: string) => Promise<unknown>
  onOutcome: (alertId: string, outcome: Outcome) => Promise<unknown>
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** Fixed x-axis ticks on whole 2-minute marks inside the 10-minute window. */
function timeTicks(now: number): number[] {
  const step = 2 * 60 * 1000
  const out: number[] = []
  for (let t = Math.ceil((now - HISTORY_MS) / step) * step; t <= now; t += step) out.push(t)
  return out
}

export function PatientDetail({ patientId, state, backend, now, onAck, onOutcome }: Props) {
  const live = state.patients[patientId]
  const [history, setHistory] = useState<Alert[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Refetch the history whenever an alert for this patient appears or changes.
  const alertKey = Object.values(state.alerts)
    .filter((a) => a.patient_id === patientId)
    .map((a) => a.alert_id + a.status + a.confirmed + a.outcome)
    .join()

  useEffect(() => {
    let cancelled = false
    setError(null)
    backend
      .getAlerts({ patient_id: patientId, limit: 50 })
      .then((rows) => !cancelled && setHistory(rows))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : 'Could not load alerts'))
    return () => {
      cancelled = true
    }
  }, [backend, patientId, alertKey])

  // Chart only needs a point per second; window it to the last 10 minutes.
  const points = useMemo(() => (live ? live.history.filter((p) => p.t >= now - HISTORY_MS) : []), [live, now])
  const peak = points.reduce((m, p) => Math.max(m, p.score), 0)

  if (!live)
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <p className="text-secondary">No patient with id {patientId} on this ward.</p>
      </div>
    )

  const { patient, lastTick } = live
  const status = connectivity(live, now)
  const old = status === 'offline' || status === 'stale'
  const available = lastTick?.available
  const stats = alertStats(history ?? [])
  const open = openAlertFor(state, patientId)

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <BackLink />
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <div>
            <h1 className="text-[32px] leading-10 font-semibold">{patient.name}</h1>
            <p className="text-secondary">
              {patient.bed} · {CONDITION_LABEL[patient.condition]} · Speaks {LANGUAGE_LABEL[patient.language]}
            </p>
          </div>
          <BedsideStatus status={status} lastTickAt={lastTick?.ts ?? null} now={now} />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[400px_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          {open && <AlertPanel alert={open} patient={patient} now={now} onAck={onAck} />}
          <section aria-labelledby="now-title" className="flex flex-col gap-5 rounded-2xl bg-card p-5 ring-1 ring-line">
            <h2 id="now-title" className="text-xl leading-7 font-semibold">
              Right now
            </h2>
            <ScoreGauge score={lastTick && !nothingSensed(available) ? lastTick.score : null} />
            {lastTick && <SignalBars signals={lastTick.signals} available={available} />}
            {!old && isRising(live.history, now) && <RisingNote />}
            {!old && <MissingSenses available={available} /> /* an old reading says nothing about now */}
            {!nothingSensed(available) && <Reasons codes={lastTick?.reasons ?? []} empty={lastTick ? 'No signs of pain' : 'No readings yet'} />}
            <LiveAnalysis key={patientId} tick={lastTick} live={status === 'online'} />
          </section>
        </div>

      <section aria-labelledby="chart-title" className="self-start rounded-2xl bg-card p-5 ring-1 ring-line">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="chart-title" className="text-xl leading-7 font-semibold">
            Pain score, last 10 minutes
          </h2>
          <p className="text-[15px] text-secondary tabular-nums">
            {points.length ? `Highest ${formatScore(peak)}, now ${formatScore(points[points.length - 1].score)}` : 'No readings yet'}
          </p>
        </div>
        <p className="sr-only">
          Line chart of the pain score from received readings. {points.length} readings, peak {formatScore(peak)}. Alert threshold is{' '}
          {PAIN_FROM}.
        </p>
        <div className="h-[300px]" aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}>
              <CartesianGrid vertical={false} stroke="var(--c-line)" />
              <XAxis
                dataKey="t"
                type="number"
                scale="time"
                domain={[now - HISTORY_MS, now]}
                tickFormatter={hhmm}
                ticks={timeTicks(now)}
                allowDataOverflow
                stroke="var(--c-line-strong)"
                tick={{ fill: 'var(--c-text-3)', fontSize: 13 }}
                tickLine={false}
              />
              <YAxis
                domain={[0, 10]}
                ticks={[0, 2, 4, 6, 8, 10]}
                stroke="transparent"
                tick={{ fill: 'var(--c-text-3)', fontSize: 13 }}
                tickLine={false}
              />
              <ReferenceLine
                y={PAIN_FROM}
                stroke="var(--c-pain)"
                strokeDasharray="4 4"
                label={{ value: 'Alert level', position: 'insideTopRight', fill: 'var(--c-pain-text)', fontSize: 13 }}
              />
              {(history ?? [])
                .filter((a) => Date.parse(a.created_at) >= now - HISTORY_MS)
                .map((a) => (
                  <ReferenceLine key={a.alert_id} x={Date.parse(a.created_at)} stroke="var(--c-pain)" strokeWidth={2} />
                ))}
              <Tooltip
                cursor={{ stroke: 'var(--c-line-strong)' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null
                  const p = payload[0].payload as { t: number; score: number }
                  return (
                    <div className="rounded-lg bg-card px-3 py-2 text-sm shadow-lg ring-1 ring-line-strong">
                      <p className="text-[13px] text-secondary tabular-nums">{clockTime(new Date(p.t).toISOString())}</p>
                      <p className="font-semibold tabular-nums">
                        {formatScore(p.score)} <span className="font-normal text-secondary">{BAND_LABEL[bandFor(p.score)]}</span>
                      </p>
                    </div>
                  )
                }}
              />
              <Line type="monotone" dataKey="score" stroke="var(--c-accent-text)" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-3 text-sm text-muted">Readings since this page was opened. Red upright lines are alerts.</p>
      </section>
      </div>

      <HandoverCard backend={backend} patientId={patientId} />

      <PatientAccount key={patientId} patientId={patientId} name={patient.name} />

      <section aria-labelledby="history-title" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1">
          <h2 id="history-title" className="text-xl leading-7 font-semibold">
            Past alerts
          </h2>
          {stats.avgResponseMs !== null && (
            <p className="text-[15px] text-secondary">
              Answered in {formatDuration(stats.avgResponseMs)} on average
              {stats.judged > 0 && `, ${stats.real} of ${stats.judged} were real pain`}
            </p>
          )}
        </div>
        {error ? (
          <p role="alert" className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">
            Could not load alert history: {error}
          </p>
        ) : history === null ? (
          <p className="text-secondary">Loading alert history</p>
        ) : history.length === 0 ? (
          <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">No alerts for this patient yet</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-card ring-1 ring-line">
            <table className="w-full min-w-[860px] text-left text-[15px]">
              <thead className="border-b border-line text-sm text-secondary">
                <tr>
                  {['When', 'Score', 'What was seen', 'Patient', 'Nurse', 'What was found'].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {history.map((a) => (
                  <tr key={a.alert_id} className="align-top">
                    <td className="px-4 py-3 whitespace-nowrap tabular-nums">{clockTime(a.created_at)}</td>
                    <td className="px-4 py-3 font-semibold tabular-nums">{a.request ? '–' : formatScore(a.score)}</td>
                    <td className="max-w-[360px] px-4 py-3">{a.explanation}</td>
                    <td className="px-4 py-3 text-secondary">{a.request?.need === 'hand' ? 'Raised a hand' : a.request ? 'Asked on the help board' : a.confirmed === 'yes' ? 'Answered yes' : CONFIRMATION_LABEL[a.confirmed]}</td>
                    <td className="px-4 py-3">
                      {a.status === 'open' ? (
                        <span className="inline-flex h-7 items-center rounded-md bg-pain px-2.5 text-sm font-semibold text-on-pain">Waiting</span>
                      ) : (
                        <>
                          {a.acked_by}
                          <span className="block text-sm text-secondary tabular-nums">after {responseTime(a.created_at, a.acked_at)}</span>
                        </>
                      )}
                    </td>
                    <td className="w-[230px] px-4 py-3">
                      {a.outcome ? (
                        <span className={a.outcome === 'real_pain' ? 'font-semibold' : 'text-secondary'}>{OUTCOME_LABEL[a.outcome]}</span>
                      ) : a.status === 'open' || a.request ? (
                        <span className="text-muted">–</span>
                      ) : (
                        <OutcomeControl size="sm" patientName={patient.name} onOutcome={(o) => onOutcome(a.alert_id, o)} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

function BackLink() {
  return (
    <a href={wardHref} className="-ml-2 inline-flex h-11 items-center gap-2 self-start rounded-lg px-2 text-[15px] font-medium text-accent-text hover:bg-raised">
      <ArrowLeft size={18} strokeWidth={2} aria-hidden="true" /> All beds
    </a>
  )
}
