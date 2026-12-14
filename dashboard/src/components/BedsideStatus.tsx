import { Wifi, WifiOff } from 'lucide-react'
import { formatDuration } from '../lib/time'
import type { Connectivity } from '../state/ward'

/** Online / no signal / offline, as icon + words, never a coloured dot alone. */
export function BedsideStatus({ status, lastTickAt, now }: { status: Connectivity; lastTickAt: string | null; now: number }) {
  if (status === 'online')
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] text-secondary">
        <Wifi size={14} strokeWidth={1.75} aria-hidden="true" className="text-accent-text" /> Bedside online
      </span>
    )
  const quiet = lastTickAt ? formatDuration(now - Date.parse(lastTickAt)) : null
  const label =
    status === 'offline' ? 'Bedside offline' : status === 'stale' ? `No signal for ${quiet}` : 'Bedside not seen yet'
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary">
      <WifiOff size={14} strokeWidth={1.75} aria-hidden="true" className="text-secondary" /> {label}
    </span>
  )
}
