import type { TickMessage } from '../types'
import { BAND_LABEL, bandFor, type Band } from './bands'

export interface LiveEvent {
  id: number
  t: number
  text: string
  band: Band
}

const SENSES = [
  ['face', 'The face is out of view', 'The face is in view again'],
  ['body', 'The shoulders are out of view', 'The shoulders are in view again'],
  ['sound', 'The phone hears no sound', 'The phone hears sound again'],
] as const

/** What changed between two readings, in plain words: signs that started or stopped, the score band,
 *  and anything the phone can no longer see or hear. */
export function changes(prev: TickMessage | null, next: TickMessage, label: (code: TickMessage['reasons'][number]) => string): string[] {
  const before = prev?.reasons ?? []
  const out: string[] = []
  for (const [key, gone, back] of SENSES) {
    const was = prev?.available?.[key] ?? true
    const is = next.available?.[key] ?? true
    if (was !== is) out.push(is ? back : gone)
  }
  for (const code of next.reasons) if (!before.includes(code)) out.push(`${label(code)} started`)
  for (const code of before) if (!next.reasons.includes(code)) out.push(`${label(code)} stopped`)
  const band = bandFor(next.score)
  if (prev ? bandFor(prev.score) !== band : band !== 'calm') out.push(`Score ${next.score.toFixed(1)}, now ${BAND_LABEL[band]}`)
  return out
}
