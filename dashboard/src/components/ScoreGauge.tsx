import { Check, Eye, TriangleAlert } from 'lucide-react'
import { BAND_LABEL, bandFor, formatScore, PAIN_FROM, WATCH_FROM, type Band } from '../lib/bands'

// The score as a number, a word and a position on a 0-10 scale. The scale shows
// where "watch" and "pain" start. The bedside phone draws the same scale.

export const BAND_TEXT: Record<Band, string> = {
  calm: 'text-calm-text',
  watch: 'text-watch-text',
  pain: 'text-pain-text',
}

const BAND_ICON: Record<Band, typeof Check> = { calm: Check, watch: Eye, pain: TriangleAlert }

export function BandLabel({ score }: { score: number }) {
  const band = bandFor(score)
  const Icon = BAND_ICON[band]
  return (
    <span className={`inline-flex items-center gap-1.5 text-[15px] font-semibold ${BAND_TEXT[band]}`}>
      <Icon size={17} strokeWidth={2.25} aria-hidden="true" />
      {BAND_LABEL[band]}
    </span>
  )
}

const ZONES: { band: Band; width: number; className: string }[] = [
  { band: 'calm', width: WATCH_FROM, className: 'bg-calm rounded-l-full' },
  { band: 'watch', width: PAIN_FROM - WATCH_FROM, className: 'bg-watch' },
  { band: 'pain', width: 10 - PAIN_FROM, className: 'bg-pain rounded-r-full' },
]

export function ScoreGauge({ score }: { score: number | null }) {
  const has = score !== null && Number.isFinite(score)
  const value = has ? Math.min(10, Math.max(0, score)) : 0
  const band = bandFor(value)

  return (
    <div
      role="meter"
      aria-label="Pain score"
      aria-valuemin={0}
      aria-valuemax={10}
      aria-valuenow={has ? value : undefined}
      aria-valuetext={has ? `Pain score ${formatScore(value)} out of 10, ${BAND_LABEL[band]}` : 'No score yet'}
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="tabular-nums">
          <span className="text-[40px] leading-none font-semibold">{has ? formatScore(value) : '–'}</span>
          <span className="ml-1 text-[15px] text-muted">/10</span>
        </p>
        {has ? <BandLabel score={value} /> : <span className="text-[15px] text-muted">Waiting for data</span>}
      </div>
      <div className="relative mt-3 flex gap-0.5" aria-hidden="true">
        {ZONES.map((z) => (
          <span key={z.band} className={`h-2 ${has ? z.className : 'bg-line-strong first:rounded-l-full last:rounded-r-full'}`} style={{ width: `${z.width * 10}%` }} />
        ))}
        {has && (
          <span
            className="absolute -top-1 h-4 w-1.5 -translate-x-1/2 rounded-full bg-primary ring-[3px] ring-card transition-[left] duration-300 ease-out"
            style={{ left: `${value * 10}%` }}
          />
        )}
      </div>
    </div>
  )
}
