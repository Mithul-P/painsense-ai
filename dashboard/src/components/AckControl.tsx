import { useId, useState, type FormEvent } from 'react'
import { useLocalStorage } from '../hooks/useLocalStorage'

export const NURSE_KEY = 'painsense.nurseName'

interface Props {
  onAck: (ackedBy: string) => Promise<unknown>
  patientName: string
  caregiverName?: string
}

// Acknowledge button. The first time, it asks for the nurse's name and
// remembers it on this device (localStorage), so after that one click is
// enough. "Change" lets a new shift put in their own name.
export function AckControl({ onAck, patientName, caregiverName }: Props) {
  const [name, setName] = useLocalStorage<string>(NURSE_KEY, '')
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
    if (caregiverName) return void send(caregiverName)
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

  const button =
    'inline-flex h-12 items-center justify-center rounded-[10px] bg-accent px-5 text-[15px] font-medium text-on-accent shadow-[inset_0_1px_0_rgb(255_255_255/0.12)] transition-[background-color,transform] duration-150 ease-out hover:bg-accent-hover active:scale-[0.98] disabled:opacity-60'

  if (asking)
    return (
      <form onSubmit={submit} className="flex flex-col gap-2">
        <label htmlFor={inputId} className="text-sm text-secondary">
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
            className="h-12 min-w-0 flex-1 rounded-[10px] border border-line-strong bg-raised px-3 text-[15px] text-primary placeholder:text-muted"
          />
          <button type="submit" className={button} disabled={!draft.trim()}>
            Acknowledge
          </button>
        </div>
        <button type="button" onClick={() => setAsking(false)} className="self-start text-sm text-secondary underline-offset-4 hover:underline">
          Cancel
        </button>
      </form>
    )

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={start} disabled={busy} className={`${button} w-full`} aria-label={`Acknowledge alert for ${patientName}`}>
        {busy ? 'Acknowledging…' : 'Acknowledge care request'}
      </button>
      <p className="text-xs leading-relaxed text-secondary">Marks the request as seen and notifies the bedside. Assessment and care still need to be provided.</p>
      {caregiverName && !busy && <p className="text-[13px] text-muted">As {caregiverName}</p>}
      {!caregiverName && name && !busy && (
        <p className="text-[13px] text-muted">
          As {name} ·{' '}
          <button
            type="button"
            className="text-secondary underline underline-offset-4 hover:text-primary"
            onClick={() => {
              setDraft(name)
              setAsking(true)
            }}
          >
            Change
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-primary">
          Could not acknowledge: {error}. Try again.
        </p>
      )}
    </div>
  )
}
