// Score bands for the live gauge. The contract defines the alert rule
// (score >= 6 held for 10 s) but not display bands, so the dashboard uses:
//   calm   0   - < 4
//   watch  4   - < 6
//   pain   6   - 10   (same threshold the bedside uses to start an alert)

export type Band = 'calm' | 'watch' | 'pain'

export const WATCH_FROM = 4
export const PAIN_FROM = 6

export function bandFor(score: number): Band {
  if (score >= PAIN_FROM) return 'pain'
  if (score >= WATCH_FROM) return 'watch'
  return 'calm'
}

export const BAND_LABEL: Record<Band, string> = {
  calm: 'Low cues',
  watch: 'Elevated cues',
  pain: 'High cues',
}

/** Clamp to 0-10 and keep one decimal place, as the contract specifies. */
export function formatScore(score: number): string {
  const clamped = Math.min(10, Math.max(0, score))
  return clamped.toFixed(1)
}
