import { PAIN_FROM } from '../lib/bands'
import { HISTORY_MS, type ScorePoint } from '../state/ward'

const W = 300
const H = 44

/** The last 10 minutes of scores as one thin line, with the alert level marked. */
export function Sparkline({ points, now }: { points: ScorePoint[]; now: number }) {
  const from = now - HISTORY_MS
  const x = (t: number) => ((t - from) / HISTORY_MS) * W
  const y = (score: number) => H - 2 - (score / 10) * (H - 4)
  const shown = points.filter((p) => p.t >= from)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-11 w-full" aria-hidden="true">
      <line x1={0} x2={W} y1={y(PAIN_FROM)} y2={y(PAIN_FROM)} className="stroke-pain" strokeWidth={1} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" opacity={0.7} />
      {shown.length > 1 && (
        <polyline
          points={shown.map((p) => `${x(p.t).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ')}
          fill="none"
          className="stroke-accent-text"
          strokeWidth={2}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  )
}
