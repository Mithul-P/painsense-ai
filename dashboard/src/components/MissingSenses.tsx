import { EyeOff } from 'lucide-react'
import { missingLabel } from '../lib/labels'
import type { Available } from '../types'

/** Says what the phone cannot see or hear, so that a low score is not read as "no pain". */
export function MissingSenses({ available }: { available?: Available }) {
  const label = missingLabel(available)
  if (!label) return null
  return (
    <p className="flex items-start gap-1.5 text-sm font-semibold text-watch-text">
      <EyeOff size={16} strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0" /> {label}
    </p>
  )
}

/** With no face, body or sound there is nothing to score. */
export const nothingSensed = (available?: Available) =>
  available !== undefined && !available.face && !available.body && !available.sound
