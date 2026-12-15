import { PROMPT_TEXT } from '@bedside/text'
import { SEED_PATIENTS } from '../mock/mockBackend'
import { CheckCircle2, CircleDashed, Pause, Play, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Backend } from '../api/backend'
import { Button } from '../components/Button'
import { apiRequest } from '../api/request'
import { HandoverCard } from '../components/HandoverCard'
import { PatientCard } from '../components/PatientCard'
import { Reasons } from '../components/Reasons'
import { BandLabel } from '../components/ScoreGauge'
import type { Mode } from '../hooks/useWard'
import { CONDITION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import { openAlertFor, type WardState } from '../state/ward'
import { playVoice } from '../lib/speak'
import type { Alert, HelpComingMessage, Language } from '../types'
import { AREA_LABEL, DemoRun, RULES, type Frame, type Scenario } from './engine'
import { PhoneFace } from './PhoneFace'
import { SCENARIOS } from './scenarios'
import { createSink, fetchHealth, fetchPromptAudio, type DemoSink, type ServiceHealth } from './sink'

// What the phone says after the nurse acknowledges (same text as backend/app/services/phrases.py),
// used only on the demo data, where no backend sends help_coming.
const HELP_COMING: Record<Language, string> = {
  en: 'Help is coming. {name} is on the way.',
  ta: 'உதவி வருகிறது. {name} வந்துகொண்டிருக்கிறார்.',
  hi: 'मदद आ रही है। {name} आ रहे हैं।',
}

interface Props {
  state: WardState
  backend: Backend
  mode: Mode
  now: number
  /** The header's voice switch: off = the demo stays silent. */
  soundOn: boolean
}

interface Timings {
  firstCueT: number | null
  alertT: number | null
  sentAt: number | null
  /** Wall-clock ms when the event was sent, to spot the alert when it arrives. */
  sentWall: number | null
  backendMs: number | null
  screenMs: number | null
}

const NO_TIMINGS: Timings = { firstCueT: null, alertT: null, sentAt: null, sentWall: null, backendMs: null, screenMs: null }

export function DemoStage({ state, backend, mode, now, soundOn }: Props) {
  const [scenario, setScenario] = useState<Scenario>(SCENARIOS[0])
  const [frames, setFrames] = useState<Frame[]>([])
  const [running, setRunning] = useState(false)
  const [alertId, setAlertId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [timings, setTimings] = useState<Timings>(NO_TIMINGS)
  const [health, setHealth] = useState<ServiceHealth | null>(null)
  const [help, setHelp] = useState<HelpComingMessage | null>(null)
  const alertRef = useRef<Promise<Alert> | null>(null)
  const voiceRef = useRef({ soundOn, language: 'en' as Language })

  const runRef = useRef<DemoRun | null>(null)
  const sinkRef = useRef<DemoSink | null>(null)
  const timerRef = useRef<number | null>(null)

  const live = mode === 'live'
  const frame = frames[frames.length - 1] ?? null
  const patientLive = state.patients[scenario.patientId]
  const missing = live && state.ready && !patientLive
  const language = patientLive?.patient.language ?? 'en'
  voiceRef.current = { soundOn, language }

  useEffect(() => {
    if (!live) {
      setHealth(null)
      return
    }
    void fetchHealth().then(setHealth)
  }, [live])

  const stop = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current)
    timerRef.current = null
    setRunning(false)
  }, [])

  const reset = useCallback(() => {
    stop()
    sinkRef.current?.close()
    sinkRef.current = null
    runRef.current = null
    setFrames([])
    setAlertId(null)
    setError(null)
    setTimings(NO_TIMINGS)
    setHelp(null)
    alertRef.current = null
  }, [stop])

  useEffect(() => reset, [reset]) // leave the page: stop and disconnect

  const tickOnce = useCallback(() => {
    const run = runRef.current
    const sink = sinkRef.current
    if (!run || !sink) return
    const f = run.step()
    setFrames((prev) => [...prev, f])

    // The phone asks the patient out loud: ElevenLabs' voice from the backend, or the browser's.
    if (f.event) {
      const { soundOn: on, language: lang } = voiceRef.current
      if (on) {
        const audio = sink.kind === 'live' ? fetchPromptAudio(run.scenario.patientId) : Promise.resolve(null)
        void audio.then((src) => playVoice(src, PROMPT_TEXT[lang], lang))
      }
    }

    if (f.phase !== 'done') {
      sink.tick({
        type: 'tick',
        patient_id: run.scenario.patientId,
        ts: new Date().toISOString(),
        score: f.smoothed,
        signals: f.signals,
        reasons: f.reasons,
        available: { face: f.faceVisible, body: true, sound: true },
      })
    }
    if (f.reasons.length) setTimings((x) => (x.firstCueT === null ? { ...x, firstCueT: f.t } : x))
    if (f.event) {
      const sentAt = performance.now()
      setTimings((x) => ({ ...x, alertT: f.t, sentAt, sentWall: Date.now() }))
      alertRef.current = sink.event(f.event)
      alertRef.current
        .then((alert) => {
          setAlertId(alert.alert_id)
          setTimings((x) => ({ ...x, backendMs: Math.round(performance.now() - sentAt) }))
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
    }
    if (f.answer) {
      const { answer } = f
      // The alert itself may have failed; that error is already on the screen.
      alertRef.current?.then((alert) => sink.answer(alert.alert_id, answer)).catch(() => {})
    }
    if (f.phase === 'done') stop()
  }, [stop])

  const play = useCallback(() => {
    if (!runRef.current) {
      runRef.current = new DemoRun(scenario)
      sinkRef.current = createSink(backend, scenario.patientId)
      // help_coming from the backend: show it on the phone and say it to the patient.
      sinkRef.current.onHelpComing = (m) => {
        setHelp(m)
        if (voiceRef.current.soundOn) void playVoice(m.audio_url ? backend.audioSrc(m.audio_url) : null, m.text, m.language)
      }
    }
    setRunning(true)
    tickOnce()
    timerRef.current = window.setInterval(tickOnce, 1000)
  }, [backend, scenario, tickOnce])

  // The alert reached the caregiver screen (it arrived over the dashboard
  // WebSocket into the ward state): measure the moment it first appears.
  const arrived =
    timings.sentWall !== null
      ? Object.values(state.alerts).find(
          (a) => a.patient_id === scenario.patientId && Date.parse(a.created_at) >= (timings.sentWall ?? 0) - 1500,
        )
      : undefined
  useEffect(() => {
    if (arrived && timings.sentAt !== null && timings.screenMs === null) {
      setTimings((x) => ({ ...x, screenMs: Math.round(performance.now() - (x.sentAt ?? 0)) }))
    }
  }, [arrived, timings.sentAt, timings.screenMs])
  const shownAlert = (alertId ? state.alerts[alertId] : undefined) ?? arrived

  // The nurse acknowledged it: the patient is cared for and settles.
  useEffect(() => {
    if (shownAlert?.status !== 'acked') return
    runRef.current?.acknowledged()
    // On the demo data there is no backend to send help_coming, so the page plays that part.
    const sink = sinkRef.current
    if (sink?.kind === 'mock' && shownAlert.acked_by) {
      const lang = voiceRef.current.language
      const text = HELP_COMING[lang].replace('{name}', shownAlert.acked_by)
      sink.onHelpComing?.({
        type: 'help_coming',
        patient_id: shownAlert.patient_id,
        alert_id: shownAlert.alert_id,
        acked_by: shownAlert.acked_by,
        language: lang,
        text,
        audio_url: null,
        ts: new Date().toISOString(),
      })
    }
  }, [shownAlert?.status, shownAlert?.acked_by, shownAlert?.alert_id, shownAlert?.patient_id])

  // Switching scenario or backend starts clean.
  useEffect(() => {
    reset()
  }, [scenario, backend, reset])

  const addSamplePatients = () => {
    Promise.all(SEED_PATIENTS.filter((p) => !state.patients[p.patient_id]).map((p) => apiRequest('/api/patients', p))).catch((e: unknown) =>
      setError(e instanceof Error ? e.message : 'Not saved'),
    )
  }

  const phaseLabel = !frame
    ? 'Ready'
    : frame.phase === 'watching'
      ? frame.heldS > 0
        ? `High score held ${frame.heldS} of ${RULES.sustainS} s`
        : 'Watching'
      : frame.phase === 'asking'
        ? 'Nurse called, asking the patient'
        : frame.phase === 'alerted'
          ? 'Nurse called'
          : frame.phase === 'relief'
            ? 'Cared for, settling'
            : 'Finished'

  return (
    <section aria-labelledby="demo-title" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 id="demo-title" className="text-[32px] leading-10 font-semibold">Live demo</h1>
          <p className="mt-1 max-w-2xl text-secondary">
            Three short stories played through the real system. A script stands in for the camera. The scores, the rules, the
            alert and the nurse's reply below are the working product.
          </p>
        </div>
        <Services live={live} health={health} />
      </div>

      {missing && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-raised p-4">
          <p>The demo needs the sample patients, and they are not in this ward.</p>
          <Button onClick={addSamplePatients}>Add the sample patients</Button>
        </div>
      )}

      <div role="tablist" aria-label="Demo scenarios" className="grid gap-3 md:grid-cols-3">
        {SCENARIOS.map((s, i) => {
          const selected = s.id === scenario.id
          return (
            <button
              key={s.id}
              role="tab"
              aria-selected={selected}
              type="button"
              onClick={() => setScenario(s)}
              className={[
                'rounded-xl p-4 text-left transition-colors duration-150',
                selected ? 'bg-card ring-2 ring-accent' : 'bg-card ring-1 ring-line hover:ring-line-strong',
              ].join(' ')}
            >
              <span className="text-[13px] text-muted">{String(i + 1).padStart(2, '0')}</span>
              <span className="mt-1 block font-medium">{s.title}</span>
              <span className="mt-1 block text-sm text-secondary">{s.summary}</span>
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {running ? (
          <Button kind="secondary" onClick={stop}>
            <Pause size={18} aria-hidden="true" /> Pause
          </Button>
        ) : (
          <Button
            disabled={missing}
            onClick={() => {
              if (frame?.phase === 'done') reset() // refs are cleared at once, so play starts a fresh run
              play()
            }}
          >
            <Play size={18} aria-hidden="true" /> {frame?.phase === 'done' ? 'Play again' : frames.length ? 'Resume' : 'Play'}
          </Button>
        )}
        <Button kind="secondary" onClick={reset}>
          <RotateCcw size={16} aria-hidden="true" /> Restart
        </Button>
        <span className="text-sm text-muted">
          {live ? 'Sending to the real backend, as a bedside phone would.' : 'Backend not running: playing on the demo data instead.'}
        </span>
      </div>

      {/* Narration: what to say at this moment, and which judging area it answers */}
      <div className="rounded-2xl bg-card p-6 ring-1 ring-line" aria-live="polite">
        <p className="text-sm font-semibold text-accent-text">
          {frame ? AREA_LABEL[frame.area] : 'Problem understanding'}
        </p>
        <p className="mt-2 text-xl leading-8">{frame ? frame.caption : scenario.summary + ' Press Play.'}</p>
        {error && <p className="mt-3 text-sm text-pain-text">Could not send the alert: {error}</p>}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* Bedside phone */}
        <div className="flex flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-line">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-medium">Bedside phone</h2>
            <span className="text-sm text-secondary">{phaseLabel}</span>
          </div>
          <div className="grid gap-5 sm:grid-cols-[200px_minmax(0,1fr)]">
            <div className="relative mx-auto w-full max-w-[220px]">
              <PhoneFace
                face={frame?.signals.face ?? 0}
                body={frame?.signals.body ?? 0}
                sound={frame?.signals.sound ?? 0}
                faceVisible={frame?.faceVisible ?? true}
                eyesClosed={frame?.eyesClosed ?? false}
                t={frame?.t ?? 0}
              />
              {help && frame?.phase !== 'asking' ? (
                <div className="absolute inset-x-2 bottom-2 rounded-lg bg-accent p-2 text-center text-[13px] leading-5 text-on-accent" lang={help.language}>
                  {help.text}
                </div>
              ) : (
                frame?.phase === 'asking' && (
                  <div className="absolute inset-x-2 bottom-2 rounded-lg bg-accent p-2 text-center text-[13px] leading-5 text-on-accent" lang={language}>
                    {PROMPT_TEXT[language]}
                  </div>
                )
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <div>
                <p className="text-sm text-secondary">Pain score (smoothed)</p>
                <p className="text-5xl font-semibold tabular-nums">
                  {frame ? frame.smoothed.toFixed(1) : '0.0'}
                  <span className="text-xl text-muted">/10</span>
                </p>
                {frame && <BandLabel score={frame.smoothed} />}
              </div>
              <Bars signals={frame?.signals} faceVisible={frame?.faceVisible ?? true} />
              {frame?.phase === 'asking' && frame.faceVisible && (
                <p className="flex items-center gap-2 text-sm" aria-live="polite">
                  Blinks:
                  {Array.from({ length: RULES.blinksForYes }, (_, i) =>
                    i < (frame.blinks ?? 0) ? (
                      <CheckCircle2 key={i} size={18} className="text-accent-text" aria-label="blink counted" />
                    ) : (
                      <CircleDashed key={i} size={18} className="text-muted" aria-label="waiting for blink" />
                    ),
                  )}
                </p>
              )}
            </div>
          </div>
          <Reasons codes={frame?.reasons ?? []} empty="No pain cues" />
          <Timeline frames={frames} />
        </div>

        {/* Caregiver side */}
        <div className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-medium">Nurse dashboard</h2>
            {patientLive && (
              <span className="text-sm text-secondary">
                {CONDITION_LABEL[patientLive.patient.condition]} · speaks {LANGUAGE_LABEL[patientLive.patient.language]}
              </span>
            )}
          </div>
          {patientLive ? (
            <PatientCard live={patientLive} alert={openAlertFor(state, scenario.patientId)} now={now} />
          ) : (
            <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">Waiting for the ward to load…</p>
          )}
          <Measured timings={timings} acked={shownAlert?.status === 'acked'} />
          {frame?.phase === 'done' && alertId && <HandoverCard backend={backend} patientId={scenario.patientId} auto />}
          {frame?.phase === 'alerted' && (
            <p className="rounded-xl bg-pain-soft p-4 text-[15px]">
              Find the alert under <strong>Needs help</strong> and press <strong>I'm on my way</strong>, as the nurse would.
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

function Services({ live, health }: { live: boolean; health: ServiceHealth | null }) {
  const items: [string, string, boolean | null][] = [
    ['Gemini', 'writes each alert reason and the shift-handover note, in English and the patient\'s language', live ? (health?.gemini ?? null) : null],
    ['ElevenLabs', 'speaks to the patient (the blink question, "help is coming") and the alert to the nurse', live ? (health?.elevenlabs ?? null) : null],
  ]
  return (
    <ul className="flex flex-wrap gap-2" aria-label="AI services">
      {items.map(([name, job, on]) => (
        <li key={name} title={job} className="inline-flex items-center gap-2 rounded-lg bg-card px-3 py-2 text-sm ring-1 ring-line">
          <span className={['h-2 w-2 rounded-full', on ? 'bg-accent-text' : 'bg-line-strong'].join(' ')} aria-hidden="true" />
          <span className="font-medium">{name}</span>
          <span className="text-muted">{on === null ? 'not connected' : on ? 'on' : 'no key: using fallback'}</span>
        </li>
      ))}
    </ul>
  )
}

function Bars({ signals, faceVisible }: { signals?: { face: number; body: number; sound: number }; faceVisible: boolean }) {
  const rows: [string, number, string][] = [
    ['Face', signals?.face ?? 0, faceVisible ? `${Math.round(RULES.weights.face * 100)}%` : 'not in view'],
    ['Body', signals?.body ?? 0, `${Math.round(RULES.weights.body * 100)}%`],
    ['Sound', signals?.sound ?? 0, `${Math.round(RULES.weights.sound * 100)}%`],
  ]
  return (
    <dl className="grid gap-2">
      {rows.map(([name, v, w]) => (
        <div key={name} className="grid grid-cols-[52px_minmax(0,1fr)_76px] items-center gap-3 text-sm">
          <dt className="text-secondary">{name}</dt>
          <dd className="h-2 overflow-hidden rounded-full bg-raised">
            <div className="h-full rounded-full bg-accent transition-[width] duration-700 ease-out" style={{ width: `${Math.round(v * 100)}%` }} />
          </dd>
          <dd className="text-right text-[13px] text-muted">{w}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Raw and smoothed score over the scenario, with the alert line at 6. */
function Timeline({ frames }: { frames: Frame[] }) {
  const W = 400
  const H = 90
  const n = Math.max(40, frames.length)
  const x = (i: number) => (i / (n - 1)) * W
  const y = (s: number) => H - (s / 10) * H
  const line = (k: 'raw' | 'smoothed') => frames.map((f, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(f[k]).toFixed(1)}`).join(' ')
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full" preserveAspectRatio="none" role="img" aria-label="Score over time: raw and smoothed, with the alert line at 6">
        <line x1="0" x2={W} y1={y(RULES.threshold)} y2={y(RULES.threshold)} className="stroke-pain" strokeDasharray="4 4" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {frames.length > 1 && <path d={line('raw')} fill="none" className="stroke-muted" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        {frames.length > 1 && <path d={line('smoothed')} fill="none" className="stroke-accent-text" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-4 text-xs text-muted">
        <span><span className="text-accent-text">━</span> smoothed score</span>
        <span>─ raw score</span>
        <span><span className="text-pain-text">┄</span> alert line (6, for 10 s)</span>
      </figcaption>
    </figure>
  )
}

function Measured({ timings, acked }: { timings: Timings; acked: boolean }) {
  const rows: [string, string][] = [
    ['First sign of pain → alert sent', timings.firstCueT !== null && timings.alertT !== null ? `${timings.alertT - timings.firstCueT} s` : '–'],
    ['Backend: reason + voice + saved', timings.backendMs !== null ? `${timings.backendMs} ms` : '–'],
    ['Sent → on the nurse screen', timings.screenMs !== null ? `${timings.screenMs} ms` : '–'],
    ['Nurse on the way', acked ? 'yes' : '–'],
  ]
  return (
    <dl className="grid gap-px overflow-hidden rounded-2xl bg-line ring-1 ring-line">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-4 bg-card px-5 py-3">
          <dt className="text-sm text-secondary">{k}</dt>
          <dd className="text-sm font-semibold tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  )
}
