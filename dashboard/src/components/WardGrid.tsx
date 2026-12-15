import { Search } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { CONDITION_LABEL } from '../lib/labels'
import type { WardState } from '../state/ward'
import { openAlertFor } from '../state/ward'
import { Button } from './Button'
import { PatientCard } from './PatientCard'

// Beds stay in a fixed order (the snapshot's): cards that jump around when
// scores change are hard to follow. The alerting card stands out by colour
// and frame instead of moving.
export function WardGrid({ state, now, actions, children }: { state: WardState; now: number; actions?: ReactNode; children?: ReactNode }) {
  const [search, setSearch] = useState('')
  const [alertsOnly, setAlertsOnly] = useState(false)
  const wanted = search.trim().toLowerCase()
  const visible = state.order.filter((id) => {
    const p = state.patients[id].patient
    if (alertsOnly && !openAlertFor(state, id)) return false
    return `${p.name} ${p.bed} ${CONDITION_LABEL[p.condition]}`.toLowerCase().includes(wanted)
  })
  return (
    <section aria-labelledby="ward-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ward-title" className="mr-auto text-xl leading-7 font-semibold">
          All beds
        </h2>
        <label className="flex h-11 items-center gap-2 rounded-[10px] bg-card px-3 ring-1 ring-line-strong ring-inset focus-within:ring-2 focus-within:ring-accent-text">
          <Search size={18} strokeWidth={1.75} className="shrink-0 text-secondary" aria-hidden="true" />
          <input
            type="search"
            aria-label="Find a patient or bed"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Patient or bed"
            className="w-32 min-w-0 bg-transparent text-[15px] outline-none placeholder:text-muted"
          />
        </label>
        <Button kind={alertsOnly ? 'primary' : 'secondary'} aria-pressed={alertsOnly} onClick={() => setAlertsOnly(!alertsOnly)}>
          Alerts only
        </Button>
        {actions}
      </div>
      {children}
      {!state.ready && state.order.length === 0 ? (
        <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">Waiting for the patient list</p>
      ) : visible.length === 0 ? (
        <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">
          {state.order.length === 0 ? 'No patients yet. Add the first one.' : alertsOnly ? 'No patient here is waiting for help.' : 'No patient matches.'}
        </p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-4">
          {visible.map((id) => (
            <PatientCard key={id} live={state.patients[id]} alert={openAlertFor(state, id)} now={now} />
          ))}
        </div>
      )}
    </section>
  )
}
