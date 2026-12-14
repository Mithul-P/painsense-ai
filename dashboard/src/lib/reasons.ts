import type { ReasonCode } from '../types'

export type ReasonSource = 'face' | 'body' | 'sound'

interface ReasonInfo {
  label: string
  source: ReasonSource
}

// One short English label per contract reason code. Labels describe what a
// nurse would see or hear at the bedside, so they can check it themselves.
export const REASONS: Record<ReasonCode, ReasonInfo> = {
  brow_lowering: { label: 'Brows pulled down', source: 'face' },
  eye_tightening: { label: 'Eyes squeezed', source: 'face' },
  nose_wrinkle: { label: 'Nose wrinkled', source: 'face' },
  lip_raise: { label: 'Upper lip raised', source: 'face' },
  mouth_open_tense: { label: 'Mouth open, tense', source: 'face' },
  restlessness: { label: 'Restless movement', source: 'body' },
  guarding: { label: 'Guarding a body area', source: 'body' },
  rocking: { label: 'Rocking', source: 'body' },
  groaning: { label: 'Groaning', source: 'sound' },
  crying: { label: 'Crying', source: 'sound' },
  screaming: { label: 'Screaming', source: 'sound' },
  heavy_breathing: { label: 'Heavy breathing', source: 'sound' },
}

/** Readable label for a reason code. Unknown codes (a newer bedside build)
 *  are still shown, turned from snake_case into a sentence-case phrase. */
export function reasonLabel(code: string): string {
  const known = REASONS[code as ReasonCode]
  if (known) return known.label
  const words = code.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function reasonSource(code: string): ReasonSource | null {
  return REASONS[code as ReasonCode]?.source ?? null
}
