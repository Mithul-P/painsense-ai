import { TrendingUp } from 'lucide-react'

/** Shown when the score climbed over the last two minutes but is still below the alert level. */
export function RisingNote() {
  return (
    <p className="flex items-start gap-1.5 text-sm font-semibold text-watch-text">
      <TrendingUp size={16} strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0" /> Rising over the last 2 minutes
    </p>
  )
}
