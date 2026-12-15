import { HeartPulse, ShieldCheck } from 'lucide-react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { apiRequest } from '../api/request'
import { BACKEND_URL } from '../lib/config'
import { Button } from './Button'
import { Field } from './Field'

interface User {
  email: string
  name: string
  role?: 'caregiver' | 'patient'
}

interface Props {
  /** Look around with sample patients instead, without signing in. */
  onSample: () => void
  children: (nurse: string, signOut: () => void) => ReactNode
}

const CHECK_MS = 15_000

// Nurses sign in before they see the ward. The check runs on: it lets the page
// in again when the backend comes back, and shows the sign-in page when the
// session has ended.
export function AuthGate({ onSample, children }: Props) {
  const [user, setUser] = useState<User | null>(null)
  const [state, setState] = useState<'checking' | 'ready' | 'offline'>('checking')

  useEffect(() => {
    let active = true
    const check = async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/api/auth/me`)
        if (!active) return
        if (res.ok) {
          const found = (await res.json()) as User
          // A patient's phone page may be open in this browser too. Here a nurse signs in next to it.
          setUser((before) => (found.role === 'patient' && before?.role !== 'patient' ? null : found))
        } else if (res.status === 401) setUser(null)
        setState(res.ok || res.status === 401 ? 'ready' : 'offline')
      } catch {
        if (active) setState('offline') // someone signed in stays: the header shows the lost connection
      }
    }
    void check()
    const timer = setInterval(check, state === 'offline' ? 4000 : CHECK_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [state])

  const signOut = () => {
    apiRequest('/api/auth/logout', {})
      .then(() => setUser(null))
      .catch(() => window.alert('Could not sign out. Check the connection and try again.'))
  }

  if (user?.role === 'patient') return <PatientsPhone name={user.name} onNurse={() => setUser(null)} />
  if (user) return children(user.name, signOut)
  if (state === 'checking') return <main className="p-8 text-secondary">Opening the ward</main>
  return <SignIn offline={state === 'offline'} onUser={setUser} onSample={onSample} />
}

/** A patient's own sign-in is only for the phone page. The ward stays closed. */
function PatientsPhone({ name, onNurse }: { name: string; onNurse: () => void }) {
  return (
    <main className="grid min-h-screen place-items-center p-4">
      <section className="flex w-full max-w-[460px] flex-col gap-5 rounded-3xl bg-card p-8 ring-1 ring-line">
        <HeartPulse size={32} strokeWidth={1.75} className="text-accent-text" aria-hidden="true" />
        <div>
          <h1 className="text-2xl font-semibold">This sign-in is for {name}'s phone</h1>
          <p className="mt-2 text-secondary">It opens the phone page at the bed. The ward page is for nurses only.</p>
        </div>
        <Button size="lg" onClick={onNurse}>
          Sign in as a nurse
        </Button>
      </section>
    </main>
  )
}

function SignIn({ offline, onUser, onSample }: { offline: boolean; onUser: (user: User) => void; onSample: () => void }) {
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true)
    setError('')
    try {
      onUser(await apiRequest<User>(creating ? '/api/auth/register' : '/api/auth/login', fields))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work.')
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-screen place-items-center p-4">
      <div className="grid w-full max-w-[920px] overflow-hidden rounded-3xl bg-card ring-1 ring-line md:grid-cols-[.9fr_1.1fr]">
        <section className="flex flex-col gap-6 bg-bar p-8 text-on-bar md:p-12">
          <p className="flex items-center gap-3 text-xl font-semibold">
            <HeartPulse size={32} strokeWidth={1.75} className="text-brand" aria-hidden="true" /> PainSense
          </p>
          <div className="md:mt-8">
            <h1 className="text-4xl leading-tight font-semibold">Care that notices.</h1>
            <p className="mt-4 leading-7 text-on-bar-2">PainSense watches for signs of pain in patients who cannot speak, and calls the nurse.</p>
          </div>
          <p className="flex items-center gap-3 border-t border-on-bar/20 pt-5 text-[15px] text-on-bar-2 md:mt-auto">
            <ShieldCheck size={20} className="shrink-0" aria-hidden="true" /> Video and sound never leave the phone at the bed
          </p>
        </section>

        <section className="p-7 md:p-10">
          <h2 className="text-2xl font-semibold">{creating ? 'Create a nurse account' : 'Sign in'}</h2>
          {offline && (
            <p role="status" className="mt-4 rounded-xl bg-raised p-4 text-[15px]">
              The PainSense backend is not reachable. This page keeps trying.
            </p>
          )}
          <form className="mt-6 grid gap-4" onSubmit={submit} key={String(creating)}>
            {creating && <Field label="Your name" name="name" required minLength={2} maxLength={80} autoComplete="name" placeholder="e.g. Nurse Priya" />}
            <Field label="Email" name="email" type="email" required maxLength={254} autoComplete="username" />
            <Field
              label="Password"
              name="password"
              type="password"
              required
              minLength={12}
              maxLength={128}
              autoComplete={creating ? 'new-password' : 'current-password'}
              hint={creating && 'At least 12 characters'}
            />
            {creating && (
              <Field label="Invite code" name="invite_code" type="password" required autoComplete="off" hint="From the person who runs the backend: it is in backend/data/invite_code.txt" />
            )}
            {error && (
              <p role="alert" className="text-[15px] font-medium text-pain-text">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" disabled={busy || offline}>
              {busy ? 'One moment' : creating ? 'Create account' : 'Sign in'}
            </Button>
          </form>
          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-[15px]">
            <button
              type="button"
              className="text-accent-text underline underline-offset-4"
              onClick={() => {
                setCreating(!creating)
                setError('')
              }}
            >
              {creating ? 'I have an account' : 'Create an account'}
            </button>
            <button type="button" className="text-accent-text underline underline-offset-4" onClick={onSample}>
              Look around with sample patients
            </button>
          </div>
        </section>
      </div>
    </main>
  )
}
