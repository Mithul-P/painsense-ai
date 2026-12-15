import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { AlertQueue } from './components/AlertQueue'
import { AuthGate } from './components/AuthGate'
import { Header } from './components/Header'
import { IntegrationPanel } from './components/IntegrationPanel'
import { ModeBanner } from './components/ModeBanner'
import { PatientRegistration } from './components/PatientRegistration'
import { WardGrid } from './components/WardGrid'
import { WardSummary } from './components/WardSummary'
import { useAnnouncer } from './hooks/useAnnouncer'
import { useHashRoute, wardHref } from './hooks/useHashRoute'
import { useLocalStorage } from './hooks/useLocalStorage'
import { useNow } from './hooks/useNow'
import { NurseContext } from './hooks/useNurse'
import { useWard, type Mode } from './hooks/useWard'
import { USE_MOCK } from './lib/config'
import { awaitingOutcome, openAlerts, recentlyAcked } from './state/ward'

// The detail page carries the charting library; load it only when opened.
const DemoStage = lazy(() => import('./demo/DemoStage').then((m) => ({ default: m.DemoStage })))
const PatientDetail = lazy(() => import('./components/PatientDetail').then((m) => ({ default: m.PatientDetail })))

export default function App() {
  const [sample, setSample] = useState(USE_MOCK)
  if (sample) return <Ward mode="sample" onLeave={USE_MOCK ? undefined : () => setSample(false)} />
  return (
    <AuthGate onSample={() => setSample(true)}>
      {(nurse, signOut) => (
        <NurseContext value={nurse}>
          <Ward mode="live" nurse={nurse} onLeave={signOut} />
        </NurseContext>
      )}
    </AuthGate>
  )
}

/** `onLeave`: sign out, or leave the sample patients. */
function Ward({ mode, nurse, onLeave }: { mode: Mode; nurse?: string; onLeave?: () => void }) {
  const { state, conn, backend, ack, recordOutcome } = useWard(mode)
  const now = useNow(1000)
  const { patientId, demo } = useHashRoute()
  const [theme, setTheme] = useLocalStorage<'dark' | 'light'>('painsense.theme', 'light')
  const [soundOn, setSoundOn] = useLocalStorage<boolean>('painsense.sound', true)

  const open = useMemo(() => openAlerts(state), [state])
  const acked = useMemo(() => recentlyAcked(state), [state])
  const unanswered = awaitingOutcome(state, now)
  const others = open.filter((a) => a.patient_id !== patientId)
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

  const queue = (
    <AlertQueue
      open={open}
      unanswered={unanswered}
      acked={acked}
      patientFor={patientFor}
      now={now}
      onAck={ack}
      onOutcome={recordOutcome}
    />
  )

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
        nurse={nurse}
        onSignOut={onLeave}
      />
      {mode === 'sample' && <ModeBanner onLeave={onLeave} />}

      <main id="main" className="mx-auto flex max-w-[1600px] flex-col gap-8 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        {/* One patient's page must never hide that another one is waiting. */}
        {patientId && others.length > 0 && (
          <a href={wardHref} className="-mb-2 flex items-center justify-between gap-4 rounded-xl bg-pain px-5 py-3 font-semibold text-on-pain">
            {others.map((a) => patientFor(a.patient_id)?.name ?? a.patient_id).join(', ')} {others.length > 1 ? 'need' : 'needs'} help
            <span className="underline underline-offset-4">Show</span>
          </a>
        )}
        {demo ? (
          <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_400px]">
            <Suspense fallback={<p className="text-secondary">Loading demo</p>}>
              <DemoStage state={state} backend={backend} mode={mode} now={now} soundOn={soundOn} />
            </Suspense>
            <aside>{queue}</aside>
          </div>
        ) : patientId ? (
          <Suspense fallback={<p className="text-secondary">Loading patient</p>}>
            <PatientDetail patientId={patientId} state={state} backend={backend} now={now} onAck={ack} onOutcome={recordOutcome} />
          </Suspense>
        ) : (
          <>
            <WardSummary state={state} open={open} now={now} />
            <div className="grid gap-8 lg:grid-cols-[400px_minmax(0,1fr)] xl:grid-cols-[440px_minmax(0,1fr)]">
              {queue}
              {mode === 'live' ? <PatientRegistration>{(button, form) => <WardGrid state={state} now={now} actions={button}>{form}</WardGrid>}</PatientRegistration> : <WardGrid state={state} now={now} />}
            </div>
            {mode === 'live' && <IntegrationPanel />}
          </>
        )}
      </main>
    </div>
  )
}
