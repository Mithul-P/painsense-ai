import { AudioLines, PersonStanding, ScanFace } from 'lucide-react'
import type { Available, Signals } from '../types'

const ROWS = [
  { key: 'face', label: 'Face', Icon: ScanFace },
  { key: 'body', label: 'Body', Icon: PersonStanding },
  { key: 'sound', label: 'Sound', Icon: AudioLines },
] as const

/** How strongly each of the three senses saw pain: the reason behind the score. */
export function SignalBars({ signals, available }: { signals: Signals; available?: Available }) {
  return (
    <dl className="grid gap-2">
      {ROWS.map(({ key, label, Icon }) => {
        const pct = Math.round(signals[key] * 100)
        const missing = available?.[key] === false
        return (
          <div key={key} className="grid grid-cols-[84px_1fr_44px] items-center gap-3 text-[15px]">
            <dt className="flex items-center gap-2 text-secondary">
              <Icon size={17} strokeWidth={1.75} aria-hidden="true" /> {label}
            </dt>
            {missing ? (
              <dd className="col-span-2 text-right text-secondary">{key === 'sound' ? 'Not heard' : 'Not visible'}</dd>
            ) : (
              <>
                <div className="h-2 overflow-hidden rounded-full bg-raised" aria-hidden="true">
                  <div className="h-full rounded-full bg-accent-text transition-[width] duration-300 ease-out" style={{ width: `${pct}%` }} />
                </div>
                <dd className="text-right tabular-nums">{pct}%</dd>
              </>
            )}
          </div>
        )
      })}
    </dl>
  )
}
