import { KeyRound } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest } from '../api/request'
import { Button } from './Button'
import { Field } from './Field'

// A sign-in for one patient's own phone. It opens only that patient's phone
// page: no ward, no other patients, no alerts.
export function PatientAccount({ patientId, name }: { patientId: string; name: string }) {
  const path = `/api/patients/${encodeURIComponent(patientId)}/account`
  const [account, setAccount] = useState<{ email: string | null } | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    apiRequest<{ email: string | null }>(path)
      .then((a) => active && setAccount(a))
      .catch(() => {}) // sample patients, or no connection: nothing to set up
    return () => {
      active = false
    }
  }, [path])

  if (!account) return null

  const change = async (body?: object) => {
    setBusy(true)
    setError('')
    try {
      setAccount(await apiRequest(path, body, body ? 'POST' : 'DELETE'))
      setOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Not saved')
    }
    setBusy(false)
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    void change(Object.fromEntries(new FormData(e.currentTarget)))
  }

  return (
    <section aria-labelledby="account-title" className="flex flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-line">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-[62ch]">
          <h2 id="account-title" className="text-xl leading-7 font-semibold">
            Sign-in for the patient's phone
          </h2>
          <p className="mt-1 text-[15px] text-secondary">
            {account.email
              ? `${name}'s phone signs in with ${account.email}. It opens only this patient's phone page.`
              : `For a phone that stays with ${name} or the family. It opens only this patient's phone page, never the ward.`}
          </p>
        </div>
        {account.email ? (
          <Button
            kind="secondary"
            disabled={busy}
            onClick={() => window.confirm(`Remove this sign-in? The phone of ${name} will stop sending readings until a nurse signs in on it.`) && void change()}
          >
            {busy ? 'One moment' : 'Remove sign-in'}
          </Button>
        ) : (
          !open && (
            <Button kind="secondary" onClick={() => setOpen(true)}>
              <KeyRound size={18} strokeWidth={1.75} aria-hidden="true" /> Create sign-in
            </Button>
          )
        )}
      </div>
      {open && !account.email && (
        <form onSubmit={submit} className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
          <Field label="Email for this phone" name="email" type="email" required maxLength={254} autoFocus autoComplete="off" />
          <Field label="Password" name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" hint="At least 12 characters" />
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving' : 'Save sign-in'}
            </Button>
            <Button
              kind="secondary"
              onClick={() => {
                setOpen(false)
                setError('')
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="text-[15px] font-medium text-pain-text">
          Not saved: {error}
        </p>
      )}
    </section>
  )
}
