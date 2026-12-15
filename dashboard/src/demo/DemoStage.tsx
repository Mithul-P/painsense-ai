import { CheckCircle2, CircleDashed, Pause, Play, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Backend } from '../api/backend'
import { HandoverCard } from '../components/HandoverCard'
import { PatientCard } from '../components/PatientCard'
import { Reasons } from '../components/Reasons'
import { BandLabel } from '../components/ScoreGauge'
import { SignalBars } from '../components/SignalBars'
import { useTween } from '../hooks/useTween'
import type { ReasonSource } from '../lib/reasons'
import type { Mode } from '../hooks/useWard'
import { CONDITION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import { openAlertFor, type WardState } from '../state/ward'
import { playVoice } from '../lib/speak'
import type { HelpComingMessage, Language } from '../types'
import { AREA_LABEL, DemoRun, RULES, type Frame, type Scenario } from './engine'
import { PhoneFace } from './PhoneFace'
import { SCENARIOS } from './scenarios'
import { createSink, fetchHealth, fetchPromptAudio, type DemoSink, type ServiceHealth } from './sink'

// The question the bedside phone asks (text from shared/CONTRACT.md).
const PROMPT: Record<Language, string> = {
  en: 'Are you in pain? Blink twice for yes.',
  ta: 'உங்களுக்கு வலிக்கிறதா? ஆம் என்றால் இரண்டு முறை கண் சிமிட்டுங்கள்.',
  hi: 'क्या आपको दर्द हो रहा है? हाँ के लिए दो बार पलकें झपकाइए।',
}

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
  const [focus, setFocus] = useState<ReasonSource | null>(null)
  const [scenario, setScenario] = useState<Scenario>(SCENARIOS[0])
  const [frames, setFrames] = useState<Frame[]>([])
  const [running, setRunning] = useState(false)
  const [alertId, setAlertId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [timings, setTimings] = useState<Timings>(NO_TIMINGS)
  const [health, setHealth] = useState<ServiceHealth | null>(null)
  const [help, setHelp] = useState<HelpComingMessage | null>(null)
  const askedRef = useRef(false)
  const voiceRef = useRef({ soundOn, language: 'en' as Language })

  const runRef = useRef<DemoRun | null>(null)
  const sinkRef = useRef<DemoSink | null>(null)
  const timerRef = useRef<number | null>(null)

  const live = mode.kind === 'live'
  const frame = frames[frames.length - 1] ?? null
  const patientLive = state.patients[scenario.patientId]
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
    askedRef.current = false
  }, [stop])

  useEffect(() => reset, [reset]) // leave the page: stop and disconnect

  const tickOnce = useCallback(() => {
    const run = runRef.current
    const sink = sinkRef.current
    if (!run || !sink) return
    const f = run.step()
    setFrames((prev) => [...prev, f])

    // The phone asks the patient out loud: ElevenLabs' voice from the backend, or the browser's.
    if (f.phase === 'asking' && !askedRef.current) {
      askedRef.current = true
      const { soundOn: on, language: lang } = voiceRef.current
      if (on) {
        const audio = sink.kind === 'live' ? fetchPromptAudio(run.scenario.patientId) : Promise.resolve(null)
        void audio.then((src) => playVoice(src, PROMPT[lang], lang))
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
      })
    }
    if (f.reasons.length) setTimings((x) => (x.firstCueT === null ? { ...x, firstCueT: f.t } : x))
    if (f.event) {
      const sentAt = performance.now()
      setTimings((x) => ({ ...x, alertT: f.t, sentAt, sentWall: Date.now() }))
      sink
        .event(f.event)
        .then((alert) => {
          setAlertId(alert.alert_id)
          setTimings((x) => ({ ...x, backendMs: Math.round(performance.now() - sentAt) }))
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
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

  const phaseLabel = !frame
    ? 'Ready'
    : frame.phase === 'watching'
      ? frame.heldS > 0
        ? `High score held ${frame.heldS} of ${RULES.sustainS} s`
        : 'Watching'
      : frame.phase === 'asking'
        ? 'Asking the patient'
        : frame.phase === 'alerted'
          ? 'Alert sent to caregiver'
          : frame.phase === 'relief'
            ? 'Cared for, settling'
            : 'Finished'

  return (
    <section aria-labelledby="demo-title" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 id="demo-title" className="text-2xl font-medium">Live demo</h1>
          <p className="mt-1 max-w-2xl text-secondary">
            Three short stories played through the real system. A script stands in for the camera; every score, rule, alert and
            acknowledgement below is the working product.
          </p>
        </div>
        <Services live={live} health={health} />
      </div>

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
              <span className="font-mono text-xs text-muted">{String(i + 1).padStart(2, '0')}</span>
              <span className="mt-1 block font-medium">{s.title}</span>
              <span className="mt-1 block text-sm text-secondary">{s.summary}</span>
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {running ? (
          <button type="button" onClick={stop} className="press inline-flex h-11 items-center gap-2 rounded-lg bg-raised px-5 font-medium ring-1 ring-line-strong">
            <Pause size={18} aria-hidden="true" /> Pause
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (frame?.phase === 'done') reset() // refs are cleared at once, so play starts a fresh run
              play()
            }}
            className="press inline-flex h-11 items-center gap-2 rounded-lg bg-accent px-5 font-medium text-on-accent hover:bg-accent-hover"
          >
            <Play size={18} aria-hidden="true" /> {frame?.phase === 'done' ? 'Play again' : frames.length ? 'Resume' : 'Play'}
          </button>
        )}
        <button type="button" onClick={reset} className="press inline-flex h-11 items-center gap-2 rounded-lg px-4 text-secondary ring-1 ring-line hover:bg-raised hover:text-primary">
          <RotateCcw size={16} aria-hidden="true" /> Restart
        </button>
        <span className="text-sm text-muted">
          {live ? 'Sending to the real backend, as a bedside phone would.' : 'Backend not running: playing on the demo data instead.'}
        </span>
      </div>

      {/* Narration: what to say at this moment, and which judging area it answers */}
      <div className="rounded-2xl bg-card p-6 ring-1 ring-line" aria-live="polite">
        <div key={frame ? frame.caption : 'intro'} className="animate-enter">
          <p className="text-sm text-accent-text">{frame ? AREA_LABEL[frame.area] : 'Problem understanding'}</p>
          <p className="mt-2 text-xl leading-8">{frame ? frame.caption : scenario.summary + ' Press Play.'}</p>
        </div>
        {error && <p className="mt-3 text-sm text-attention-text">Could not send the alert: {error}</p>}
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
                <div className="animate-enter absolute inset-x-2 bottom-2 rounded-lg bg-accent p-2 text-center text-[13px] leading-5 text-on-accent" lang={help.language}>
                  {help.text}
                </div>
              ) : (
                frame?.phase === 'asking' && (
                  <div className="animate-enter absolute inset-x-2 bottom-2 rounded-lg bg-accent p-2 text-center text-[13px] leading-5 text-on-accent" lang={language}>
                    {PROMPT[language]}
                  </div>
                )
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <div>
                <p className="text-sm text-secondary">Pain score (smoothed)</p>
                <p className="text-5xl tracking-tight tabular-nums">
                  <TweenedScore value={frame ? frame.smoothed : 0} />
                  <span className="text-xl text-muted">/10</span>
                </p>
                {frame && <BandLabel score={frame.smoothed} />}
              </div>
              <SignalBars
                signals={frame?.signals ?? null}
                score={frame ? frame.raw : null}
                faceVisible={frame?.faceVisible ?? true}
                highlight={focus}
                onHighlight={setFocus}
              />
              <HoldBar heldS={frame?.heldS ?? 0} />
              {frame?.phase === 'asking' && (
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
          <Reasons codes={frame?.reasons ?? []} empty="No pain cues" highlight={focus} onHighlight={setFocus} />
          <Timeline frames={frames} />
        </div>

        {/* Caregiver side */}
        <div className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-medium">Caregiver dashboard</h2>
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
            <p className="animate-enter rounded-xl bg-attention-soft p-4 text-sm ring-1 ring-attention">
              Open the alert in the <strong>Open alerts</strong> panel and press <strong>Acknowledge</strong>, as the nurse would.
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
          <span className={['h-2 w-2 rounded-full', on ? 'bg-accent-text' : 'bg-offline'].join(' ')} aria-hidden="true" />
          <span className="font-medium">{name}</span>
          <span className="text-muted">{on === null ? 'not connected' : on ? 'on' : 'no key: using fallback'}</span>
        </li>
      ))}
    </ul>
  )
}

function TweenedScore({ value }: { value: number }) {
  const shown = useTween(value) ?? value
  return <>{shown.toFixed(1)}</>
}

/** How long the smoothed score has stayed at or above the alert line, out of the 10 s needed. */
function HoldBar({ heldS }: { heldS: number }) {
  const held = Math.min(heldS, RULES.sustainS)
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-[13px] leading-5">
        <span className="text-secondary">Held above {RULES.threshold}</span>
        <span className="font-mono text-xs text-muted tabular-nums">
          {held} of {RULES.sustainS} s
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-line" role="meter" aria-label="Seconds held above the alert line"
        aria-valuemin={0} aria-valuemax={RULES.sustainS} aria-valuenow={held}>
        <div className="bar-fill rounded-full bg-attention" style={{ '--v': held / RULES.sustainS } as React.CSSProperties} />
      </div>
    </div>
  )
}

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
        <line x1="0" x2={W} y1={y(RULES.threshold)} y2={y(RULES.threshold)} className="stroke-attention" strokeDasharray="4 4" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {frames.length > 1 && <path d={line('raw')} fill="none" className="stroke-muted" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        {frames.length > 1 && <path d={line('smoothed')} fill="none" className="stroke-accent-text" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-4 text-xs text-muted">
        <span><span className="text-accent-text">━</span> smoothed score</span>
        <span>─ raw score</span>
        <span><span className="text-attention-text">┄</span> alert line (6, held 10 s)</span>
      </figcaption>
    </figure>
  )
}

function Measured({ timings, acked }: { timings: Timings; acked: boolean }) {
  const rows: [string, string][] = [
    ['First pain cue → alert sent', timings.firstCueT !== null && timings.alertT !== null ? `${timings.alertT - timings.firstCueT} s` : '–'],
    ['Backend: reason + voice + saved', timings.backendMs !== null ? `${timings.backendMs} ms` : '–'],
    ['Sent → on caregiver screen', timings.screenMs !== null ? `${timings.screenMs} ms` : '–'],
    ['Acknowledged by caregiver', acked ? 'yes' : '–'],
  ]
  return (
    <dl className="grid gap-px overflow-hidden rounded-2xl bg-line ring-1 ring-line">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-4 bg-card px-5 py-3">
          <dt className="text-sm text-secondary">{k}</dt>
          <dd className="font-mono text-sm tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  )
}
