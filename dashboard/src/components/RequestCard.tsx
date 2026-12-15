import { BellRing, CircleHelp, Droplets, Hand, HeartPulse, MoveHorizontal, ThermometerSun, Toilet } from 'lucide-react'
import { NEED_LABEL, PLACE_LABEL } from '../lib/labels'
import type { CareRequest, Need, Place } from '../types'

const ICON: Record<Need, typeof Hand> = { water: Droplets, position: MoveHorizontal, pain: HeartPulse, temperature: ThermometerSun, toilet: Toilet, nurse: BellRing, hand: Hand }

// What the patient asked for, in words, with an icon, and for pain the place on the body.
export function RequestCard({ request }: { request: CareRequest }) {
  const Icon = ICON[request.need]
  return (
    <section aria-label="What the patient asked for" className="flex items-center justify-between gap-4 rounded-xl bg-raised p-4">
      <div className="flex min-w-0 items-center gap-4">
        <Icon size={36} strokeWidth={1.75} className="shrink-0 text-accent-text" aria-hidden="true" />
        <div>
          <p className="text-[22px] leading-7 font-semibold">{NEED_LABEL[request.need]}</p>
          {request.place && <p className="text-[17px] text-secondary">{PLACE_LABEL[request.place]}</p>}
        </div>
      </div>
      {request.place && (request.place === 'unsure' ? <CircleHelp size={48} strokeWidth={1.5} className="text-muted" aria-hidden="true" /> : <BodyPlace place={request.place} />)}
    </section>
  )
}

/** The same figure as on the patient's phone, with the painful part in red. */
function BodyPlace({ place }: { place: Place }) {
  const on = (p: Place) => (p === place ? 'fill-pain' : 'fill-line-strong')
  return (
    <svg viewBox="0 0 120 220" className="h-28 shrink-0" aria-hidden="true">
      <circle cx="60" cy="24" r="18" className={on('head')} />
      <path d="M38 48h44v36H38z" className={place === 'back' ? 'fill-pain' : on('chest')} />
      <path d="M38 88h44v34H38z" className={place === 'back' ? 'fill-pain' : on('belly')} />
      <rect x="18" y="48" width="16" height="76" rx="8" className={on('arms')} />
      <rect x="86" y="48" width="16" height="76" rx="8" className={on('arms')} />
      <rect x="38" y="126" width="20" height="86" rx="9" className={on('legs')} />
      <rect x="62" y="126" width="20" height="86" rx="9" className={on('legs')} />
    </svg>
  )
}
