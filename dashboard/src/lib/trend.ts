import type { ScorePoint } from '../state/ward'
import { PAIN_FROM } from './bands'

// An early warning before the alert level is reached. It never calls anybody:
// it only tells a nurse who looks at the ward which bed is getting worse.
const SPAN_MS = 2 * 60_000
const PART_MS = 30_000
const MIN_READINGS = 10
const MIN_RISE = 1.5
const MIN_SCORE = 3

const mean = (points: ScorePoint[]) => points.reduce((sum, p) => sum + p.score, 0) / points.length

/** True when the last 30 seconds are clearly higher than the 30 seconds two minutes ago. */
export function isRising(history: ScorePoint[], now: number): boolean {
  const recent = history.filter((p) => p.t > now - PART_MS && p.t <= now + 5000)
  const before = history.filter((p) => p.t > now - SPAN_MS - PART_MS && p.t <= now - SPAN_MS + PART_MS)
  if (recent.length < MIN_READINGS || before.length < MIN_READINGS) return false
  const score = mean(recent)
  return score >= MIN_SCORE && score < PAIN_FROM && score - mean(before) >= MIN_RISE
}
