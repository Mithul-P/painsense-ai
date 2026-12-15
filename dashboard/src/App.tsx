import { Activity, BellRing, HeartPulse, ShieldCheck, Users, Timer } from 'lucide-react'
import type { ReactNode } from 'react'
import { lazy, Suspense, useCallback, useEffect, useMemo } from 'react'
import { AuthGate, type User } from './components/AuthGate'
import { PatientRegistration } from './components/PatientRegistration'
import { AlertQueue } from './components/AlertQueue'
import { Header } from './components/Header'
import { ModeBanner } from './components/ModeBanner'
import { WardGrid } from './components/WardGrid'
import { useAnnouncer } from './hooks/useAnnouncer'
import { useHashRoute } from './hooks/useHashRoute'
import { useLocalStorage } from './hooks/useLocalStorage'
import { useNow } from './hooks/useNow'
import { useWard } from './hooks/useWard'
import { BACKEND_URL } from './lib/config'
import { formatDuration } from './lib/time'
import { connectivity, openAlerts, recentlyAcked } from './state/ward'

// The detail page carries the charting library; load it only when opened.
const PatientDetail = lazy(() => import('./components/PatientDetail').then((m) => ({ default: m.PatientDetail })))

export default function App() {
  return <AuthGate>{(user, logout) => <WardApp user={user} logout={logout} />}</AuthGate>
}

function WardApp({ user, logout }: { user: User; logout: () => Promise<void> }) {
  const { state, conn, mode, backend, ack, retryLive } = useWard()
  const now = useNow(1000)
  const { patientId } = useHashRoute()
  const [theme, setTheme] = useLocalStorage<'dark' | 'light'>('painsense.theme', 'light')
  const [soundOn, setSoundOn] = useLocalStorage<boolean>('painsense.sound', true)

  const open = useMemo(() => openAlerts(state), [state])
  const acked = useMemo(() => recentlyAcked(state), [state])
  const patients = Object.values(state.patients)
  const monitored = patients.filter((p) => connectivity(p, now) === 'online' && p.lastTick !== null).length
  const elapsed = Object.values(state.alerts).filter((a) => a.status === 'acked' && a.acked_at).map((a) => Date.parse(a.acked_at!) - Date.parse(a.created_at)).filter((v) => Number.isFinite(v) && v >= 0)
  const notReporting = Math.max(0, patients.length - monitored)
  const averageAck = elapsed.length ? formatDuration(elapsed.reduce((sum, v) => sum + v, 0) / elapsed.length) : '—'
  const patientFor = useCallback((id: string) => state.patients[id]?.patient, [state.patients])
  const audioSrc = useCallback((u: string) => backend.audioSrc(u), [backend])

  const { needsUnlock, unlock } = useAnnouncer(open, { enabled: soundOn, audioSrc, patientFor })

  useEffect(() => {
    document.documentElement.className = theme
  }, [theme])

  // The browser tab title shows open alerts, for when the tab is in the background.
  useEffect(() => {
    document.title = open.length ? `(${open.length}) Pain alert · PainSense ward` : 'PainSense ward'
  }, [open.length])

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-30 focus:rounded-md focus:bg-card focus:px-3 focus:py-2">
        Skip to content
      </a>
      <Header
        conn={conn}
        now={now}
        soundOn={soundOn}
        onToggleSound={() => setSoundOn(!soundOn)}
        needsUnlock={needsUnlock}
        onUnlock={unlock}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      />
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6 lg:px-8">
        <p className="text-sm text-secondary">Signed in as <strong>{user.name}</strong></p>
        {user.email && <button className="rounded-lg border border-line bg-card px-3 py-2 text-sm" onClick={() => { void logout().catch(() => window.alert('Could not sign out. Check the connection and try again.')) }}>Sign out</button>}
      </div>
      <ModeBanner mode={mode} backendUrl={BACKEND_URL} onRetry={retryLive} />

      <main id="main" className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6 lg:px-8 lg:py-8">
        {!patientId && (
          <>
            <section aria-label="Care monitoring overview" className="clinical-hero relative mb-6 overflow-hidden rounded-3xl p-5 sm:p-6">
              <HeartPulse size={160} strokeWidth={0.7} className="pointer-events-none absolute -right-3 -bottom-9 hidden text-white opacity-10 sm:block" aria-hidden="true" />
              <p className="hero-kicker mb-2 text-xs font-semibold tracking-widest uppercase">Caregiver workspace · {mode.kind === 'mock' ? 'Simulation' : 'Monitoring'}</p>
              <h1 className="text-3xl font-semibold leading-tight sm:text-4xl">Ward overview</h1>
              <p className="mt-2 max-w-xl text-sm leading-6 sm:text-base">See who needs attention, track bedside connectivity and respond to patient alerts.</p>
              <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                <span className="rounded-full border border-white/25 px-3 py-1.5">{open.length} alerts to review</span>
                <span className="rounded-full border border-white/25 px-3 py-1.5">{notReporting} beds without current readings</span>
                <span className="flex items-center gap-2 text-xs"><ShieldCheck size={16} aria-hidden="true" /> Media stays on the bedside device</span>
              </div>
            </section>
            <section aria-label="Ward metrics" className="mb-7 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Metric icon={<Users size={19} />} label="Registered patients" value={state.ready ? String(patients.length) : '—'} detail="Patients in this ward" />
              <Metric icon={<Activity size={19} />} label="Live readings" value={state.ready ? String(monitored) : '—'} detail="Devices sending recent cues" />
              <Metric icon={<BellRing size={19} />} label="Open alerts" value={state.ready ? String(open.length) : '—'} detail="Awaiting acknowledgement" urgent={open.length > 0} />
              <Metric icon={<Timer size={19} />} label="Average acknowledgement" value={averageAck} detail={elapsed.length ? `Across ${elapsed.length} session alerts` : 'No acknowledged alerts this session'} />
            </section>
          </>
        )}
        <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="order-2 min-w-0 lg:order-1">
          {patientId ? (
            <Suspense fallback={<p className="text-secondary">Loading patient</p>}>
              <PatientDetail patientId={patientId} state={state} backend={backend} now={now} />
            </Suspense>
          ) : (
            <>{mode.kind === 'live' && <PatientRegistration />}<WardGrid state={state} now={now} /></>
          )}
        </div>
        <aside className="order-1 lg:sticky lg:top-24 lg:order-2 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto lg:pr-2 lg:pb-4">
          <AlertQueue caregiverName={user.email ? user.name : undefined} open={open} acked={acked} patientFor={patientFor} now={now} onAck={(id) => ack(id, user.name)} />
        </aside>
        </div>
        <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-line py-4 text-xs text-muted">
          <span>PainSense AI · Hack Nexus · Caregiver decision support</span>
          <span>Experimental cue score, not a diagnosis. A low score does not rule out pain.</span>
        </footer>
      </main>
    </div>
  )
}

function Metric({ icon, label, value, detail, urgent = false }: { icon: ReactNode; label: string; value: string; detail: string; urgent?: boolean }) {
  return (
    <article className="clinical-card min-w-0 rounded-2xl border border-line bg-card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-secondary">{label}</p>
        <span aria-hidden="true" className={`shrink-0 rounded-xl p-2 ${urgent ? 'bg-attention-soft text-attention-text' : 'bg-raised text-accent-text'}`}>{icon}</span>
      </div>
      <p className={`mt-3 break-words text-2xl font-semibold tabular-nums sm:text-3xl ${urgent ? 'text-attention-text' : ''}`}>{value}</p>
      <p className="mt-1 text-xs leading-5 text-muted">{detail}</p>
    </article>
  )
}
