import { lazy, Suspense, useCallback, useEffect, useMemo } from 'react'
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
import { openAlerts, recentlyAcked } from './state/ward'

// The detail page carries the charting library; load it only when opened.
const DemoStage = lazy(() => import('./demo/DemoStage').then((m) => ({ default: m.DemoStage })))
const PatientDetail = lazy(() => import('./components/PatientDetail').then((m) => ({ default: m.PatientDetail })))

export default function App() {
  const { state, conn, mode, backend, ack, retryLive } = useWard()
  const now = useNow(1000)
  const { patientId, demo } = useHashRoute()
  const [theme, setTheme] = useLocalStorage<'dark' | 'light'>('painsense.theme', 'dark')
  const [soundOn, setSoundOn] = useLocalStorage<boolean>('painsense.sound', true)

  const open = useMemo(() => openAlerts(state), [state])
  const acked = useMemo(() => recentlyAcked(state), [state])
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
        screen={demo ? 'demo' : patientId ? 'patient' : 'ward'}
        openCount={open.length}
        conn={conn}
        now={now}
        soundOn={soundOn}
        onToggleSound={() => setSoundOn(!soundOn)}
        needsUnlock={needsUnlock}
        onUnlock={unlock}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      />
      <ModeBanner mode={mode} backendUrl={BACKEND_URL} onRetry={retryLive} />

      {/* The ward is one wide page with the featured alert on top. The patient
          and demo pages keep the open-alerts column beside them, so an alert can
          be acknowledged without leaving the page. */}
      {!demo && !patientId ? (
        <main id="main" className="mx-auto max-w-[1600px] px-6 py-10 lg:px-10 lg:py-12">
          <WardGrid state={state} open={open} acked={acked} patientFor={patientFor} now={now} onAck={ack} />
        </main>
      ) : (
        <main id="main" className="mx-auto grid max-w-[1600px] gap-8 px-6 py-8 lg:grid-cols-[minmax(0,1fr)_400px] lg:px-10">
          <div className="order-2 min-w-0 lg:order-1">
            {demo ? (
              <Suspense fallback={<p className="text-secondary">Loading demo</p>}>
                <DemoStage state={state} backend={backend} mode={mode} now={now} soundOn={soundOn} />
              </Suspense>
            ) : (
              <Suspense fallback={<p className="text-secondary">Loading patient</p>}>
                <PatientDetail patientId={patientId!} state={state} backend={backend} now={now} />
              </Suspense>
            )}
          </div>
          <aside className="order-1 lg:sticky lg:top-24 lg:order-2 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto lg:pr-2 lg:pb-4">
            <AlertQueue open={open} acked={acked} patientFor={patientFor} now={now} onAck={ack} />
          </aside>
        </main>
      )}
    </div>
  )
}
