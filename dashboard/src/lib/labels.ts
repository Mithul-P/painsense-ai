import type { Available, Condition, Confirmation, Language, Outcome } from '../types'

export const CONDITION_LABEL: Record<Condition, string> = {
  stroke: 'Stroke',
  dementia: 'Dementia',
  autism: 'Autism, non-verbal',
  icu: 'ICU',
  other: 'Other',
}

export const LANGUAGE_LABEL: Record<Language, string> = {
  en: 'English',
  ta: 'Tamil',
  hi: 'Hindi',
}

export const CONFIRMATION_LABEL: Record<Confirmation, string> = {
  yes: 'Patient confirmed by blinking',
  no: 'Patient answered no. Please still check',
  no_response: 'No response',
  pending: 'Asking the patient now',
}

/** What the phone cannot sense now, in plain words, or null when everything works. "No signs" would
 *  be wrong then: nobody looked. */
export function missingLabel(available?: Available): string | null {
  if (!available) return null
  const { face, body, sound } = available
  const unseen = !face && !body ? 'see the patient' : !face ? 'see the face' : !body ? 'see the body' : null
  if (unseen) return sound ? `The phone cannot ${unseen}` : `The phone cannot ${unseen} or hear any sound`
  return sound ? null : 'The phone cannot hear any sound'
}

export const OUTCOME_LABEL: Record<Outcome, string> = {
  real_pain: 'Real pain',
  false_alarm: 'False alarm',
}
