import { AudioLines, PersonStanding, ScanFace } from 'lucide-react'
import { bandFor, PAIN_FROM } from '../lib/bands'
import { contributions, MODELS } from '../lib/models'
import type { ReasonSource } from '../lib/reasons'
import type { Signals } from '../types'

export const SOURCE_ICON: Record<ReasonSource, typeof ScanFace> = {
  face: ScanFace,
  body: PersonStanding,
  sound: AudioLines,
}

const BAND_FILL = { calm: 'bg-calm', watch: 'bg-watch', pain: 'bg-attention' } as const

interface Props {
  signals: Signals | null
  /** The fused score these signals made (shown as the last bar). */
  score: number | null
  /** Model row being pointed at, so its cues can be highlighted too. */
  highlight?: ReasonSource | null
  onHighlight?: (source: ReasonSource | null) => void
  /** Ward cards: no model names, tighter rows. */
  compact?: boolean
  /** Face not in the camera: that row says so and body and sound share the score. */
  faceVisible?: boolean
}

// What each model sees, and how the three combine into one score. Bars grow by
// scaling (never by animating width) and settle in 400ms with the shared curve.
export function SignalBars({ signals, score, highlight = null, onHighlight, compact = false, faceVisible = true }: Props) {
  const parts = signals ? contributions(signals, faceVisible) : null
  const fused = score !== null && Number.isFinite(score) ? Math.min(10, Math.max(0, score)) : null

  return (
    <div className="flex flex-col gap-1" aria-label="What each model sees">
      {MODELS.map((m) => {
        const Icon = SOURCE_ICON[m.source]
        const hidden = m.source === 'face' && !faceVisible
        const value = signals && !hidden ? signals[m.source] : 0
        const active = highlight === m.source
        return (
          <div
            key={m.source}
            onMouseEnter={onHighlight && (() => onHighlight(m.source))}
            onMouseLeave={onHighlight && (() => onHighlight(null))}
            className={[
              'rounded-lg transition-colors duration-[var(--dur-feedback)] ease-out',
              compact ? 'px-0 py-0.5' : '-mx-2 px-2 py-1.5',
              active ? 'bg-raised' : '',
            ].join(' ')}
          >
            <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px] leading-5">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Icon size={14} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden="true" />
                <span className={active ? 'text-primary' : 'text-secondary'}>{m.name}</span>
                {!compact && <span className="truncate text-xs text-muted">{m.model}</span>}
              </span>
              <span className="shrink-0 font-mono text-xs text-muted tabular-nums">
                {hidden ? 'not in view' : signals ? value.toFixed(2) : '–'}
                {!compact && !hidden && <> × {Math.round(m.weight * 100)}%</>}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line" role="meter" aria-label={`${m.name} signal`}
              aria-valuemin={0} aria-valuemax={1} aria-valuenow={signals ? Number(value.toFixed(2)) : undefined}>
              <div
                className={`bar-fill rounded-full ${active ? 'bg-primary' : 'bg-secondary'}`}
                style={{ '--v': value } as React.CSSProperties}
              />
            </div>
          </div>
        )
      })}

      {!compact && (
        <div className="mt-2 border-t border-line pt-2">
          <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px] leading-5">
            <span className="text-secondary">Fused score</span>
            <span className="font-mono text-xs text-muted tabular-nums">
              {parts
                ? `${parts.face.toFixed(1)} + ${parts.sound.toFixed(1)} + ${parts.body.toFixed(1)} = ${fused !== null ? fused.toFixed(1) : '–'}`
                : '–'}
            </span>
          </div>
          <div className="relative">
            <div className="h-2 overflow-hidden rounded-full bg-line">
              <div
                className={`bar-fill rounded-full ${fused !== null ? BAND_FILL[bandFor(fused)] : 'bg-line'}`}
                style={{ '--v': fused !== null ? fused / 10 : 0 } as React.CSSProperties}
              />
            </div>
            {/* The alert line at 6. */}
            <div className="absolute -top-1 h-4 border-l border-dashed border-line-strong" style={{ left: `${PAIN_FROM * 10}%` }} aria-hidden="true" />
          </div>
          <p className="mt-1 text-xs text-muted" style={{ paddingLeft: `calc(${PAIN_FROM * 10}% - 1.5rem)` }}>
            Alert line {PAIN_FROM}
          </p>
        </div>
      )}
    </div>
  )
}
