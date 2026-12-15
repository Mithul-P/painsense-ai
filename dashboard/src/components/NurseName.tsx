import { UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { Button } from './Button'

export const NURSE_KEY = 'painsense.nurseName'

// Who is on duty at this screen. Set once at the start of a shift, so that
// nobody has to type a name while a patient is waiting.
export function NurseName() {
  const [name, setName] = useLocalStorage<string>(NURSE_KEY, '')
  const [draft, setDraft] = useState<string | null>(null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (draft?.trim()) setName(draft.trim())
    setDraft(null)
  }

  if (draft !== null)
    return (
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          autoFocus
          aria-label="Nurse on duty"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="e.g. Nurse Priya"
          autoComplete="name"
          maxLength={60}
          className="h-11 w-48 min-w-0 rounded-[10px] border border-line-strong bg-card px-3 text-[15px] placeholder:text-muted"
        />
        <Button type="submit" size="md">
          Save
        </Button>
      </form>
    )

  return (
    <Button kind="secondary" onClick={() => setDraft(name)}>
      <UserRound size={18} strokeWidth={1.75} aria-hidden="true" />
      {name ? `${name} is on duty` : 'Who is on duty?'}
    </Button>
  )
}
