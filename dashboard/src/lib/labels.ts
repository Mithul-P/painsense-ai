import type { Condition, Confirmation, Language } from '../types'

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
  pending: 'Awaiting patient response',
  yes: 'Patient indicated discomfort by blinking',
  no: 'Patient answered no',
  no_response: 'No response · assessment still needed',
}
