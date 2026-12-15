import type { WardState } from '../state/ward'
import { openAlertFor } from '../state/ward'
import { PatientCard } from './PatientCard'

// Beds stay in a fixed order (the snapshot's): cards that jump around when
// scores change are hard to follow. The alerting card stands out by colour
// and frame instead of moving.
export function WardGrid({ state, now }: { state: WardState; now: number }) {
  return (
    <section aria-labelledby="ward-title" className="flex flex-col gap-4">
      <h2 id="ward-title" className="text-xl leading-7 font-semibold">
        All beds
      </h2>
      {!state.ready && state.order.length === 0 ? (
        <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">Waiting for the patient list</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-4">
          {state.order.map((id) => (
            <PatientCard key={id} live={state.patients[id]} alert={openAlertFor(state, id)} now={now} />
          ))}
        </div>
      )}
    </section>
  )
}
