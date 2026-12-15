import { BellRing, CircleCheck } from 'lucide-react'
import { useNurse } from '../hooks/useNurse'
import { WATCH_FROM } from '../lib/bands'
import { formatDuration } from '../lib/time'
import { alertStats, connectivity, type WardState } from '../state/ward'
import type { Alert } from '../types'
import { nothingSensed } from './MissingSenses'
import { NurseName } from './NurseName'

// The first thing a nurse reads: is anyone waiting for help? Then how the
// other beds are, and whether alerts are answered fast and can be trusted.
export function WardSummary({ state, open, now }: { state: WardState; open: Alert[]; now: number }) {
  const nurse = useNurse()
  const waiting = new Set(open.map((a) => a.patient_id))
  let watch = 0
  let calm = 0
  let dark = 0
  for (const id of state.order) {
    if (waiting.has(id)) continue
    const live = state.patients[id]
    // A phone that sees and hears nothing is not watching anybody.
    if (connectivity(live, now) !== 'online' || !live.lastTick || nothingSensed(live.lastTick.available)) dark++
    else if (live.lastTick.score >= WATCH_FROM) watch++
    else calm++
  }
  const stats = alertStats(Object.values(state.alerts))
  const n = waiting.size

  return (
    <section aria-label="Ward summary" className="flex flex-col gap-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div>
        <h1 className={`flex items-center gap-3 text-[28px] leading-9 font-semibold ${n ? 'text-pain-text' : ''}`}>
          {n ? (
            <BellRing size={28} strokeWidth={2} className="shrink-0" aria-hidden="true" />
          ) : (
            <CircleCheck size={28} strokeWidth={2} className="shrink-0 text-calm-text" aria-hidden="true" />
          )}
          {n === 0 ? 'No patient is waiting for help' : n === 1 ? '1 patient needs help' : `${n} patients need help`}
        </h1>
        <p className="mt-1 text-secondary">
          {calm} calm, {watch} to watch
          {dark > 0 && <span className="font-semibold text-watch-text">, {dark} not being watched</span>}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        <dl className="flex gap-8">
          <div className="flex flex-col-reverse">
            <dt className="text-sm text-secondary">Average response</dt>
            <dd className="text-xl leading-7 font-semibold tabular-nums">{stats.avgResponseMs === null ? '–' : formatDuration(stats.avgResponseMs)}</dd>
          </div>
          <div className="flex flex-col-reverse">
            <dt className="text-sm text-secondary">Alerts that were real pain</dt>
            <dd className="text-xl leading-7 font-semibold tabular-nums">{stats.judged ? `${stats.real} of ${stats.judged}` : '–'}</dd>
          </div>
        </dl>
        {!nurse && <NurseName />}
      </div>
    </section>
  )
}
