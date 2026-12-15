import { Check, Eye, TriangleAlert } from 'lucide-react'
import { useTween } from '../hooks/useTween'
import { BAND_LABEL, bandFor, formatScore, PAIN_FROM, WATCH_FROM, type Band } from '../lib/bands'

// Half-circle gauge, 0 on the left and 10 on the right. The three bands are
// drawn as a faint track so the eye knows where "pain" starts; the filled arc
// shows the current score in its band's colour. The band is also written out
// with an icon, so the state never depends on colour alone.
//
// Motion: the arc is one full-length path whose dash offset settles to the new
// score (400ms, shared curve), and the number tweens with it. Nothing loops.

const R = 44
const CX = 56
const CY = 52
const GAP = 1.2 // degrees between band segments

function point(value: number) {
  const a = Math.PI - (Math.PI * value) / 10
  return [CX + R * Math.cos(a), CY - R * Math.sin(a)] as const
}

function arc(from: number, to: number) {
  const [x1, y1] = point(from)
  const [x2, y2] = point(to)
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${R} ${R} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`
}

const gapUnits = (GAP / 180) * 10

export const BAND_STROKE: Record<Band, string> = {
  calm: 'stroke-calm',
  watch: 'stroke-watch',
  pain: 'stroke-pain',
}

export const BAND_TEXT: Record<Band, string> = {
  calm: 'text-secondary',
  watch: 'text-accent-text',
  pain: 'text-attention-text',
}

export function BandIcon({ band, size = 16 }: { band: Band; size?: number }) {
  const props = { size, strokeWidth: 1.75, 'aria-hidden': true }
  if (band === 'pain') return <TriangleAlert {...props} />
  if (band === 'watch') return <Eye {...props} />
  return <Check {...props} />
}

export function BandLabel({ score }: { score: number }) {
  const band = bandFor(score)
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm font-medium ${BAND_TEXT[band]}`}>
      <BandIcon band={band} />
      {BAND_LABEL[band]}
    </span>
  )
}

interface Props {
  score: number | null
  size?: 'md' | 'lg'
}

export function ScoreGauge({ score, size = 'lg' }: Props) {
  const has = score !== null && Number.isFinite(score)
  const value = has ? Math.min(10, Math.max(0, score)) : 0
  const shown = useTween(has ? value : null) ?? value
  const band = bandFor(value)
  const width = size === 'lg' ? 176 : 128

  return (
    <div className="flex flex-col items-center" role="meter" aria-valuemin={0} aria-valuemax={10}
      aria-valuenow={has ? value : undefined}
      aria-valuetext={has ? `Pain score ${formatScore(value)} out of 10, ${BAND_LABEL[band]}` : 'No score yet'}
      aria-label="Pain score">
      <svg viewBox="0 0 112 60" width={width} height={(width * 60) / 112} aria-hidden="true" className="overflow-visible">
        <g fill="none" strokeWidth={8} className="stroke-line-strong">
          <path d={arc(0, WATCH_FROM - gapUnits)} />
          <path d={arc(WATCH_FROM + gapUnits, PAIN_FROM - gapUnits)} />
          <path d={arc(PAIN_FROM + gapUnits, 10)} />
        </g>
        {/* pathLength 10 makes the dash offset read in score units. */}
        <path
          d={arc(0, 10)}
          pathLength={10}
          fill="none"
          strokeWidth={8}
          strokeLinecap="butt"
          strokeDasharray="10 10"
          strokeDashoffset={has ? 10 - value : 10}
          className={BAND_STROKE[band]}
          style={{
            transition:
              'stroke-dashoffset var(--dur-settle) var(--ease-out), stroke var(--dur-settle) var(--ease-out)',
          }}
        />
        {/* tick marks at the band edges */}
        {[WATCH_FROM, PAIN_FROM].map((v) => {
          const [x1, y1] = point(v)
          const a = Math.PI - (Math.PI * v) / 10
          const x2 = CX + (R - 9) * Math.cos(a)
          const y2 = CY - (R - 9) * Math.sin(a)
          return <line key={v} x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-muted" strokeWidth={1} />
        })}
      </svg>
      <div className="-mt-10 flex items-baseline gap-1 tracking-tight tabular-nums">
        <span className={size === 'lg' ? 'text-[40px] leading-[44px] font-medium' : 'text-[28px] leading-8 font-medium'}>
          {has ? formatScore(shown) : '–'}
        </span>
        <span className="text-sm text-muted">/10</span>
      </div>
      <div className="mt-1 h-5">{has ? <BandLabel score={value} /> : <span className="text-sm text-muted">Waiting for data</span>}</div>
    </div>
  )
}
