import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { HeartPulse, ShieldCheck, Moon, Sun, Activity, BellRing } from 'lucide-react'
import { BACKEND_URL, USE_MOCK } from '../lib/config'

export interface User { email: string; name: string; role?: "patient" | "caregiver" }
export async function apiRequest<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(BACKEND_URL + path, {
    credentials: 'same-origin',
    ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(typeof err.detail === 'string' ? err.detail : 'Request failed (' + res.status + ')')
  }
  return res.json() as Promise<T>
}

export const fieldClass = 'w-full rounded-xl border border-line-strong bg-card px-3 py-2.5 text-primary'
export const actionClass = 'rounded-xl bg-accent px-4 py-3 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60'

export function AuthGate({ children, theme, onToggleTheme }: { children: (user: User, logout: () => Promise<void>) => ReactNode; theme: "light" | "dark"; onToggleTheme: () => void }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [register, setRegister] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (USE_MOCK) { setLoading(false); return }
    let active = true
    apiRequest<User>('/api/auth/me').then(u => { if (active && u.role !== "patient") setUser(u) }).catch(() => {}).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])
  // Periodic session check also clears displayed records after session expiry.
  useEffect(() => {
    if (!user || USE_MOCK) return
    const id = setInterval(() => {
      fetch(BACKEND_URL + '/api/auth/me', { credentials: 'same-origin' })
        .then(r => { if (r.status === 401 || r.status === 403) setUser(null) }).catch(() => {})
    }, 15000)
    return () => clearInterval(id)
  }, [user])

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fields = Object.fromEntries(new FormData(form))
    setBusy(true); setError('')
    try {
      const next = await apiRequest<User>(register ? '/api/auth/register' : '/api/auth/login', fields)
      form.reset(); setUser(next)
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not sign in') }
    finally { setBusy(false) }
  }
  async function logout() {
    await apiRequest('/api/auth/logout', {})
    setUser(null)
  }
  if (USE_MOCK) return children({ name: 'Demo caregiver', email: '' }, async () => {})
  if (loading) return <main className="p-8 text-secondary">Checking your session…</main>
  if (user) return children(user, logout)
  return (
    <main className="auth-shell grid min-h-screen place-items-center bg-page p-4 sm:p-8">
      <div className="auth-card grid w-full max-w-[1080px] overflow-hidden rounded-3xl border border-line bg-card md:grid-cols-[1fr_1fr]">
        <section className="clinical-hero auth-story flex flex-col gap-6 p-8 md:p-12">
          <div className="flex items-center gap-3"><HeartPulse size={34} aria-hidden="true" /><strong className="text-xl">PainSense AI</strong></div>
          <div className="mt-8"><p className="hero-kicker text-xs font-semibold uppercase tracking-widest">Caregiver portal</p><h1 className="mt-3 text-4xl font-semibold leading-tight">See the signs.\nRespond with care.</h1><p className="mt-4 leading-7">A thoughtful care workspace for patients whose discomfort may go unheard.</p></div>
          <div className="auth-story-features"><div><Activity size={21}/><span><strong>Observe with context</strong><small>Facial, movement and vocal signs</small></span></div><div><BellRing size={21}/><span><strong>Respond with clarity</strong><small>Prioritized care requests</small></span></div></div>
          <p className="mt-auto flex items-center gap-2 border-t border-white/20 pt-5 text-sm"><ShieldCheck size={20} /> Camera and microphone stay at the bedside</p>
        </section>
        <section className="auth-form p-7 md:p-12">
          <div className="mb-8 flex items-center justify-between gap-2"><span className="text-xs font-semibold uppercase tracking-widest text-accent-text">Secure ward access</span><button type="button" onClick={onToggleTheme} className="theme-control" aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>{theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}<span>{theme === 'dark' ? 'Light' : 'Dark'}</span></button></div>
          <h2 className="text-3xl font-semibold">{register ? 'Create caregiver account' : 'Welcome back'}</h2>
          <p className="mt-2 text-sm text-secondary">{register ? 'Use the ward invitation code provided by your team.' : 'Sign in to access your ward.'}</p>
          <form className="mt-6 grid gap-4" onSubmit={submit} key={String(register)}>
            {register && <label className="grid gap-1 text-sm">Full name<input name="name" required minLength={2} maxLength={80} autoComplete="name" className={fieldClass} /></label>}
            <label className="grid gap-1 text-sm">Email<input name="email" required type="email" autoComplete="username" maxLength={254} className={fieldClass} /></label>
            <label className="grid gap-1 text-sm">Password<input name="password" required type="password" minLength={12} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} className={fieldClass} /></label>
            {register && <label className="grid gap-1 text-sm">Ward invitation code<input name="invite_code" required type="password" autoComplete="off" className={fieldClass} /></label>}
            {error && <p role="alert" className="rounded-lg bg-attention-soft p-3 text-sm text-attention-text">{error}</p>}
            <button className={actionClass} disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}</button>
          </form>
          <button type="button" disabled={busy} onClick={() => { setRegister(!register); setError('') }} className="mt-4 text-sm font-medium text-accent-text underline">{register ? 'Already registered? Sign in' : 'New caregiver? Create account'}</button>
          <p className="mt-6 text-xs text-muted">Private single-ward prototype. Use fictional patient records and consenting adult volunteers for demonstrations.</p>
        </section>
      </div>
    </main>
  )
}
