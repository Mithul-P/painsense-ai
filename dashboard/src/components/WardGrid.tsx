import type { WardState } from '../state/ward'
import { openAlertFor } from '../state/ward'
import { PatientCard } from './PatientCard'

// Beds stay in a fixed order (the snapshot's): cards that jump around when
// scores change are hard to follow. The alerting card stands out by colour
// and frame instead of moving.
export function WardGrid({ state, now }: { state: WardState; now: number }) {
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
      {!state.ready && state.order.length === 0 ? (
        <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">Waiting for the ward list from the backend</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
          {state.order.map((id) => (
            <PatientCard key={id} live={state.patients[id]} alert={openAlertFor(state, id)} now={now} />
          ))}
        </div>
      )}
    </section>
  )
}
