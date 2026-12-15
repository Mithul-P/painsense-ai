import { useState } from 'react'
import { Search } from 'lucide-react'
import type { WardState } from '../state/ward'
import { openAlertFor } from '../state/ward'
import { PatientCard } from './PatientCard'

// Beds stay in a fixed order (the snapshot's): cards that jump around when
// scores change are hard to follow. The alerting card stands out by colour
// and frame instead of moving.
export function WardGrid({ state, now }: { state: WardState; now: number }) {
  const [search, setSearch] = useState('')
  const [alertsOnly, setAlertsOnly] = useState(false)
  const visible = state.order.filter((id) => {
    const p = state.patients[id].patient
    return (!alertsOnly || Boolean(openAlertFor(state, id))) && [p.name, p.bed, p.patient_id, p.condition].join(' ').toLowerCase().includes(search.trim().toLowerCase())
  })
  const openCount = Object.values(state.alerts).filter((a) => a.status === 'open').length
  return (
    <section aria-labelledby="ward-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 id="ward-title" className="text-[28px] leading-8 font-medium">
          Ward overview
        </h1>
        <p className="text-sm text-secondary">
          {state.order.length} patients · {openCount === 0 ? 'no open alerts' : `${openCount} open alert${openCount > 1 ? 's' : ''}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-[180px] flex-1 items-center gap-2 rounded-xl border border-line bg-card px-3 py-2 text-secondary">
          <Search size={17} aria-hidden="true" />
          <input aria-label="Search patients" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search patient or bed" className="w-full min-w-0 bg-transparent text-sm text-primary" />
        </label>
        <button type="button" aria-pressed={alertsOnly} onClick={() => setAlertsOnly(!alertsOnly)} className={`rounded-xl border px-3 py-2 text-sm font-medium ${alertsOnly ? 'border-accent bg-accent text-on-accent' : 'border-line bg-card text-secondary'}`}>Alerts only</button>
      </div>
      {!state.ready && state.order.length === 0 ? (
        <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">Waiting for the ward list from the backend</p>
      ) : visible.length === 0 ? (
        <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">{state.order.length === 0 ? 'No patients registered. Add a patient to begin.' : 'No patients match this view.'}</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-4">
          {visible.map((id) => (
            <PatientCard key={id} live={state.patients[id]} alert={openAlertFor(state, id)} now={now} />
          ))}
        </div>
      )}
    </section>
  )
}
