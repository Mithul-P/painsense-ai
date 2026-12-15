import { useId, useState, type FormEvent } from 'react'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { useNurse } from '../hooks/useNurse'
import { Button } from './Button'
import { NURSE_KEY } from './NurseName'

interface Props {
  onAck: (ackedBy: string) => Promise<unknown>
  patientName: string
}

// "I'm on my way": one press tells every screen that a nurse is going. It uses
// the signed-in nurse's name; without sign-in it asks once and remembers it.
export function AckControl({ onAck, patientName }: Props) {
  const signedIn = useNurse()
  const [saved, setName] = useLocalStorage<string>(NURSE_KEY, '')
  const name = signedIn || saved
  const [asking, setAsking] = useState(false)
  const [draft, setDraft] = useState(name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()

  const send = async (who: string) => {
    setBusy(true)
    setError(null)
    try {
      await onAck(who)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error')
      setBusy(false)
    }
  }

  const start = () => {
    if (name.trim()) return void send(name.trim())
    setDraft('')
    setAsking(true)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const who = draft.trim()
    if (!who) return
    setName(who)
    setAsking(false)
    void send(who)
  }

  if (asking)
    return (
      <form onSubmit={submit} className="flex flex-col gap-2">
        <label htmlFor={inputId} className="text-[15px] text-secondary">
          Your name, saved on this device
        </label>
        <div className="flex gap-2">
          <input
            id={inputId}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="e.g. Nurse Priya"
            autoComplete="name"
            className="h-14 min-w-0 flex-1 rounded-xl border border-line-strong bg-card px-4 text-[17px] text-primary placeholder:text-muted"
          />
          <Button type="submit" size="lg" disabled={!draft.trim()}>
            On my way
          </Button>
        </div>
        <button type="button" onClick={() => setAsking(false)} className="self-start py-1 text-[15px] text-secondary underline underline-offset-4 hover:text-primary">
          Cancel
        </button>
      </form>
    )

  return (
    <div className="flex flex-col gap-2">
      <Button size="lg" onClick={start} disabled={busy} className="w-full" aria-label={`I'm on my way to ${patientName}`}>
        {busy ? 'Telling the ward' : "I'm on my way"}
      </Button>
      {name && !busy && (
        <p className="text-sm text-secondary">
          As {name}.{' '}
          {!signedIn && (
            <button
              type="button"
              className="underline underline-offset-4 hover:text-primary"
              onClick={() => {
                setDraft(name)
                setAsking(true)
              }}
            >
              Change
            </button>
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="text-[15px] font-medium text-pain-text">
          That did not go through: {error}. Try again.
        </p>
      )}
    </div>
  )
}
