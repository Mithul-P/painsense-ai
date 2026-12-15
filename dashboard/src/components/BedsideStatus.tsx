import { Wifi, WifiOff } from 'lucide-react'
import { formatDuration } from '../lib/time'
import type { Connectivity } from '../state/ward'

/** Online / no signal / offline, as icon + words, never a coloured dot alone. */
export function BedsideStatus({ status, lastTickAt, now }: { status: Connectivity; lastTickAt: string | null; now: number }) {
  if (status === 'online')
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-secondary">
        <Wifi size={16} strokeWidth={2} aria-hidden="true" className="text-calm-text" /> Phone online
      </span>
    )
  const quiet = lastTickAt ? formatDuration(now - Date.parse(lastTickAt)) : null
  const label =
    status === 'offline' ? 'Phone offline' : status === 'stale' ? `No signal for ${quiet}` : 'No phone at this bed'
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-watch-text">
      <WifiOff size={16} strokeWidth={2} aria-hidden="true" /> {label}
    </span>
  )
}
