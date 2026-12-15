import { useEffect, useRef, useState } from 'react'
import type { Band } from '../lib/bands'
import { changes, type LiveEvent } from '../lib/liveEvents'
import { reasonLabel } from '../lib/reasons'
import { clockTime } from '../lib/time'
import type { TickMessage } from '../types'

const MAX = 8
const DOT: Record<Band, string> = { calm: 'bg-calm', watch: 'bg-watch', pain: 'bg-pain' }

/** What the phone notices, second by second, newest first. Filled while this page is open. */
export function LiveAnalysis({ tick, live }: { tick: TickMessage | null; live: boolean }) {
  const [events, setEvents] = useState<LiveEvent[]>([])
  const last = useRef<TickMessage | null>(null)
  const id = useRef(0)

  useEffect(() => {
    if (!tick || tick === last.current) return
    const found = changes(last.current, tick, reasonLabel)
    last.current = tick
    if (!found.length) return
    const t = Date.parse(tick.ts)
    const band: Band = tick.score >= 5.5 ? 'pain' : tick.score >= 4 ? 'watch' : 'calm'
    const fresh = found.map((text) => ({ id: ++id.current, t, text, band })).reverse()
    setEvents((old) => [...fresh, ...old].slice(0, MAX))
  }, [tick])

  return (
    <div className="border-t border-line pt-4">
      <h3 className="flex items-center gap-2 font-semibold">
        Live analysis
        {live && <span className="size-2 animate-pulse rounded-full bg-calm motion-reduce:animate-none" aria-hidden="true" />}
      </h3>
      {events.length ? (
        <ol className="mt-2 grid gap-1.5 text-[15px]">
          {events.map((e) => (
            <li key={e.id} className="grid grid-cols-[84px_10px_1fr] items-baseline gap-2">
              <time className="text-sm text-secondary tabular-nums">{clockTime(new Date(e.t).toISOString())}</time>
              <span className={`size-2 rounded-full ${DOT[e.band]}`} aria-hidden="true" />
              <span>{e.text}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1 text-[15px] text-secondary">{live ? 'No changes yet. Every new sign appears here with its time.' : 'Starts when the phone at this bed is watching.'}</p>
      )}
    </div>
  )
}
