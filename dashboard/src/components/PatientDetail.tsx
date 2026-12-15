import { ArrowLeft } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Backend } from '../api/backend'
import { wardHref } from '../hooks/useHashRoute'
import { BAND_LABEL, bandFor, formatScore, PAIN_FROM } from '../lib/bands'
import { CONDITION_LABEL, CONFIRMATION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import { clockTime, formatDuration, responseTime } from '../lib/time'
import { connectivity, HISTORY_MS, type WardState } from '../state/ward'
import type { ReasonSource } from '../lib/reasons'
import type { Alert } from '../types'
import { BedsideStatus } from './BedsideStatus'
import { HandoverCard } from './HandoverCard'
import { Reasons } from './Reasons'
import { ScoreGauge } from './ScoreGauge'
import { SignalBars } from './SignalBars'

interface Props {
  patientId: string
  state: WardState
  backend: Backend
  now: number
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** Fixed x-axis ticks on whole 2-minute marks inside the 10-minute window. */
function timeTicks(now: number): number[] {
  const step = 2 * 60 * 1000
  const out: number[] = []
  for (let t = Math.ceil((now - HISTORY_MS) / step) * step; t <= now; t += step) out.push(t)
  return out
}

export function PatientDetail({ patientId, state, backend, now }: Props) {
  const live = state.patients[patientId]
  const [history, setHistory] = useState<Alert[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [focus, setFocus] = useState<ReasonSource | null>(null)

  // Refetch the history whenever an alert for this patient appears or is acked.
  const alertKey = Object.values(state.alerts)
    .filter((a) => a.patient_id === patientId)
    .map((a) => a.alert_id + a.status)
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
  const responses = (history ?? []).filter((a) => a.acked_at).map((a) => Date.parse(a.acked_at!) - Date.parse(a.created_at))
  const avgResponse = responses.length ? responses.reduce((s, x) => s + x, 0) / responses.length : null

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <BackLink />
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="text-[32px] leading-9 font-medium">{patient.name}</h1>
            <p className="mt-1 text-[15px] text-secondary">
              {patient.bed} · {CONDITION_LABEL[patient.condition]} · Speaks {LANGUAGE_LABEL[patient.language]}
            </p>
            <div className="mt-3">
              <BedsideStatus status={connectivity(live, now)} lastTickAt={lastTick?.ts ?? null} now={now} />
            </div>
          </div>
          <ScoreGauge score={lastTick ? lastTick.score : null} size="md" />
        </div>
      </div>

      <section aria-labelledby="models-title" className="grid gap-6 rounded-2xl bg-card p-5 ring-1 ring-line md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 id="models-title" className="mb-3 text-lg leading-6 font-medium">
            What each model sees
          </h2>
          <SignalBars signals={lastTick?.signals ?? null} score={lastTick?.score ?? null} highlight={focus} onHighlight={setFocus} />
        </div>
        <div>
          <h3 className="mb-3 text-sm text-secondary">Signs right now</h3>
          <Reasons
            codes={lastTick?.reasons ?? []}
            empty={lastTick ? 'No pain cues right now' : 'No readings yet'}
            grouped
            highlight={focus}
            onHighlight={setFocus}
          />
        </div>
      </section>

      <section aria-labelledby="chart-title" className="rounded-2xl bg-card p-5 ring-1 ring-line">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="chart-title" className="text-lg leading-6 font-medium">
            Score, last 10 minutes
          </h2>
          <p className="font-mono text-[13px] text-secondary tabular-nums">
            {points.length ? `Peak ${formatScore(peak)} · now ${formatScore(points[points.length - 1].score)}` : 'No readings yet'}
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
                tick={{ fill: 'var(--c-text-3)', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                tickLine={false}
              />
              <YAxis
                domain={[0, 10]}
                ticks={[0, 2, 4, 6, 8, 10]}
                stroke="transparent"
                tick={{ fill: 'var(--c-text-3)', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                tickLine={false}
              />
              <ReferenceLine
                y={PAIN_FROM}
                stroke="var(--c-attention)"
                strokeDasharray="4 4"
                label={{ value: 'Alert level 6', position: 'insideTopRight', fill: 'var(--c-attention-text)', fontSize: 12 }}
              />
              {(history ?? [])
                .filter((a) => Date.parse(a.created_at) >= now - HISTORY_MS)
                .map((a) => (
                  <ReferenceLine key={a.alert_id} x={Date.parse(a.created_at)} stroke="var(--c-attention)" strokeWidth={2} />
                ))}
              <Tooltip
                cursor={{ stroke: 'var(--c-line-strong)' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null
                  const p = payload[0].payload as { t: number; score: number }
                  return (
                    <div className="rounded-lg bg-raised px-3 py-2 text-sm ring-1 ring-line-strong">
                      <p className="font-mono text-xs text-muted tabular-nums">{clockTime(new Date(p.t).toISOString())}</p>
                      <p className="font-mono tabular-nums">
                        {formatScore(p.score)} <span className="text-secondary">{BAND_LABEL[bandFor(p.score)]}</span>
                      </p>
                    </div>
                  )
                }}
              />
              <Line type="monotone" dataKey="score" stroke="var(--c-watch)" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-3 text-[13px] text-muted">Kept in this browser only, from readings received since the page opened. Yellow lines mark alerts.</p>
      </section>

      <HandoverCard backend={backend} patientId={patientId} />

      <section aria-labelledby="history-title" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="history-title" className="text-lg leading-6 font-medium">
            Alert history
          </h2>
          {avgResponse !== null && (
            <p className="text-sm text-secondary">
              Average response <span className="font-mono tabular-nums text-primary">{formatDuration(avgResponse)}</span> over{' '}
              {responses.length} acknowledged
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
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-line text-[13px] text-muted">
                <tr>
                  <th className="px-4 py-3 font-normal">Raised</th>
                  <th className="px-4 py-3 font-normal">Score</th>
                  <th className="px-4 py-3 font-normal">What was seen</th>
                  <th className="px-4 py-3 font-normal">Blink check</th>
                  <th className="px-4 py-3 font-normal">Acknowledged by</th>
                  <th className="px-4 py-3 text-right font-normal">Response time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {history.map((a) => {
                  const rt = responseTime(a.created_at, a.acked_at)
                  return (
                    <tr key={a.alert_id} className="align-top">
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-secondary tabular-nums">{clockTime(a.created_at)}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">{formatScore(a.score)}</td>
                      <td className="max-w-[340px] px-4 py-3 text-primary">{a.explanation}</td>
                      <td className="px-4 py-3 text-secondary">{a.confirmed === 'yes' ? 'Confirmed' : CONFIRMATION_LABEL[a.confirmed]}</td>
                      <td className="px-4 py-3">
                        {a.status === 'open' ? (
                          <span className="inline-flex h-6 items-center rounded-md bg-attention px-2 text-[13px] font-medium text-on-attention">
                            Open
                          </span>
                        ) : (
                          a.acked_by
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono whitespace-nowrap tabular-nums">{rt ?? '–'}</td>
                    </tr>
                  )
                })}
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
    <a href={wardHref} className="inline-flex items-center gap-2 self-start text-sm text-secondary hover:text-primary">
      <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" /> Ward overview
    </a>
  )
}
