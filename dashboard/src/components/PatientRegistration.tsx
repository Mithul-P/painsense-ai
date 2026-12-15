import { UserPlus } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { apiRequest } from '../api/request'
import { CONDITION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import type { Patient } from '../types'
import { Button } from './Button'
import { Field, SelectField } from './Field'

// Add a patient: a button beside the search, and the form under it. The new
// bed appears by itself, because the backend tells every dashboard.
export function PatientRegistration({ children }: { children: (button: ReactNode, form: ReactNode) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [added, setAdded] = useState<Patient | null>(null)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true)
    setError('')
    try {
      setAdded(await apiRequest<Patient>('/api/patients', { ...fields, patient_id: `bed-${crypto.randomUUID().slice(0, 12)}` }))
      setOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Not saved')
    }
    setBusy(false)
  }

  const button = (
    <Button
      kind="secondary"
      aria-expanded={open}
      onClick={() => {
        setOpen(!open)
        setAdded(null)
      }}
    >
      <UserPlus size={18} strokeWidth={1.75} aria-hidden="true" /> Add patient
    </Button>
  )

  return children(
    button,
    open ? (
      <form onSubmit={submit} className="grid gap-4 rounded-2xl bg-card p-5 ring-1 ring-line sm:grid-cols-2">
        <Field label="Patient name" name="name" required maxLength={80} autoFocus autoComplete="off" />
        <Field label="Ward and bed" name="bed" required maxLength={80} autoComplete="off" placeholder="Ward 3 · Bed 5" />
        <SelectField label="Condition" name="condition" options={CONDITION_LABEL} />
        <SelectField label="Language the patient understands" name="language" options={LANGUAGE_LABEL} />
        {error && (
          <p role="alert" className="text-[15px] font-medium text-pain-text sm:col-span-2">
            Not saved: {error}
          </p>
        )}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving' : 'Save patient'}
          </Button>
          <Button kind="secondary" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      </form>
    ) : added ? (
      <p role="status" className="rounded-2xl bg-raised p-4 text-[15px]">
        {added.name} is added. Now open the phone page at the bed and choose {added.name}.
      </p>
    ) : null,
  )
}
