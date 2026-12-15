import type { Condition, Confirmation, Language, Outcome } from '../types'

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

export const OUTCOME_LABEL: Record<Outcome, string> = {
  real_pain: 'Real pain',
  false_alarm: 'False alarm',
}
