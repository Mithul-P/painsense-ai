import { apiRequest } from './AuthGate'
import { ArrowLeft } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Backend } from '../api/backend'
import { wardHref } from '../hooks/useHashRoute'
import { formatScore, PAIN_FROM } from '../lib/bands'
import { CONDITION_LABEL, CONFIRMATION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import { clockTime, formatDuration, responseTime } from '../lib/time'
import { connectivity, HISTORY_MS, type WardState } from '../state/ward'
import type { Alert } from '../types'
import { BedsideStatus } from './BedsideStatus'
import { Reasons } from './Reasons'
import { ScoreGauge } from './ScoreGauge'

interface Props {
  patientId: string
  state: WardState
  backend: Backend
  now: number
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** Fixed x-axis ticks on whole 2-minute marks inside the 10-minute window. */
function timeTicks(now: number): number[] {
  const step = 2 * 60 * 1000
  const out: number[] = []
  for (let t = Math.ceil((now - HISTORY_MS) / step) * step; t <= now; t += step) out.push(t)
  return out
}

export function PatientDetail({ patientId, state, backend, now }: Props) {
  const live = state.patients[patientId]
  const [history, setHistory] = useState<Alert[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  // Refetch the history whenever an alert for this patient appears or is acked.
  const alertKey = Object.values(state.alerts)
    .filter((a) => a.patient_id === patientId)
    .map((a) => a.alert_id + a.status + a.confirmed + (a.feedback_at ?? ''))
    .join()

  useEffect(() => {
    let cancelled = false
    let expired = false
    setError(null)
    const timer = window.setTimeout(() => { expired = true; if (!cancelled) setError('Care requests could not be retrieved. Check your connection and try again.') }, 10000)
    backend
      .getAlerts({ patient_id: patientId, limit: 50 })
      .then((rows) => { if (!cancelled && !expired) setHistory(rows) })
      .catch(() => { if (!cancelled && !expired) setError('Care requests could not be retrieved. Check your connection and try again.') })
      .finally(() => window.clearTimeout(timer))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [backend, patientId, alertKey, attempt])

  // Chart only needs a point per second; window it to the last 10 minutes.
  const points = useMemo(() => (live ? live.history.filter((p) => p.t >= now - HISTORY_MS) : []), [live, now])
  const peak = points.reduce((m, p) => Math.max(m, p.score), 0)

  if (!live)
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <p className="text-secondary">{state.ready ? 'This patient is not registered in the ward.' : 'Waiting for ward records. Check the connection above.'}</p>
      </div>
    )

  const { patient, lastTick } = live
  const responses = (history ?? []).filter((a) => a.acked_at).map((a) => Date.parse(a.acked_at!) - Date.parse(a.created_at))
  const avgResponse = responses.length ? responses.reduce((s, x) => s + x, 0) / responses.length : null

  return (
    <div className="care-record flex flex-col gap-6">
      <div className="record-heading flex flex-col gap-4">
        <BackLink />
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="text-[32px] leading-9 font-medium">{patient.name}</h1>
            <p className="mt-1 text-[15px] text-secondary">
              {patient.bed} · {CONDITION_LABEL[patient.condition]} · Speaks {LANGUAGE_LABEL[patient.language]}
            </p>
            <div className="mt-3">
              <BedsideStatus status={connectivity(live, now)} lastTickAt={lastTick?.ts ?? null} now={now} />
            </div>
          </div>
          <div className="flex items-center gap-6">
            <div className="max-w-[260px]">
              <Reasons codes={lastTick?.reasons ?? []} empty={lastTick ? 'No cues detected in last reading' : 'No readings yet'} />
            </div>
            <ScoreGauge score={lastTick && connectivity(live, now) === 'online' && lastTick.assessment?.status !== 'uncertain' ? lastTick.score : null} size="md" />
          </div>
        </div>
      </div>

      {lastTick?.assessment && connectivity(live, now) === "online" && <section className="rounded-2xl border border-line bg-card p-5"><h2 className="font-semibold">Latest completed observation</h2><p className="mt-2 text-lg">{lastTick.assessment.status === "review" ? "Possible discomfort · review requested" : lastTick.assessment.status === "watch" ? "Elevated cues · watch closely" : lastTick.assessment.status === "uncertain" ? "Observation incomplete" : "No strong discomfort cues observed"}</p><p className="mt-2 text-sm text-secondary">Sample coverage: {Math.round(lastTick.assessment.coverage*100)}%. Low scores do not rule out pain.</p></section>}
      <section aria-labelledby="chart-title" className="rounded-2xl bg-card p-5 ring-1 ring-line">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="chart-title" className="text-lg leading-6 font-medium">
            Observation trend · last 10 minutes
          </h2>
          <p className="font-mono text-[13px] text-secondary tabular-nums">
            {points.length ? `Peak ${formatScore(peak)} · now ${formatScore(points[points.length - 1].score)}` : 'No readings yet'}
          </p>
        </div>
        <p className="sr-only">
          Line chart of the observed cue score from received readings. {points.length} readings, peak {formatScore(peak)}. Score reference level is{' '}
          {PAIN_FROM}.
        </p>
        <ObservationChart points={points} now={now} alerts={history ?? []} />
        <p className="mt-3 text-sm text-muted">Readings received in this session. Amber markers indicate care requests.</p>
      </section>

      <section aria-labelledby="history-title" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="history-title" className="text-lg leading-6 font-medium">
            Care request history
          </h2>
          {avgResponse !== null && (
            <p className="text-sm text-secondary">
              Average acknowledgement <span className="font-mono tabular-nums text-primary">{formatDuration(avgResponse)}</span> over{' '}
              {responses.length} acknowledged
            </p>
          )}
        </div>
        {error ? (
          <div role="alert" className="rounded-xl bg-card p-5 text-secondary ring-1 ring-line"><p>{error}</p><button className="mt-3 rounded-lg border border-line-strong px-3 py-2 text-sm text-primary" onClick={() => setAttempt(a=>a+1)}>Try again</button></div>
        ) : history === null ? (
          <p className="text-secondary">Retrieving care requests…</p>
        ) : history.length === 0 ? (
          <p className="rounded-2xl bg-card p-5 text-secondary ring-1 ring-line">No alerts for this patient yet</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-card ring-1 ring-line">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-line text-[13px] text-muted">
                <tr>
                  <th className="px-4 py-3 font-normal">Raised</th>
                  <th className="px-4 py-3 font-normal">Score</th>
                  <th className="px-4 py-3 font-normal">Observation or request</th>
                  <th className="px-4 py-3 font-normal">Communication</th>
                  <th className="px-4 py-3 font-normal">Acknowledged by</th>
                  <th className="px-4 py-3 text-right font-normal">Response time</th>
                  <th className="px-4 py-3 font-normal">Caregiver feedback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {history.map((a) => {
                  const rt = responseTime(a.created_at, a.acked_at)
                  return (
                    <tr key={a.alert_id} className="align-top">
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-secondary tabular-nums">{clockTime(a.created_at)}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">{a.source === "patient_request" ? "—" : formatScore(a.score)}</td>
                      <td className="max-w-[340px] px-4 py-3 text-primary">{a.explanation}</td>
                      <td className="px-4 py-3 text-secondary">{a.source === 'patient_request' ? 'Direct · '+(a.selection_method ?? 'touch') : a.confirmed === 'yes' ? 'Confirmed' : CONFIRMATION_LABEL[a.confirmed]}</td>
                      <td className="px-4 py-3">
                        {a.status === 'open' ? (
                          <span className="inline-flex h-6 items-center rounded-md bg-attention px-2 text-[13px] font-medium text-on-attention">
                            Open
                          </span>
                        ) : (
                          a.acked_by
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono whitespace-nowrap tabular-nums">{rt ?? '–'}</td>
                      <td className="px-4 py-3"><FeedbackControl alert={a} onSaved={updated => setHistory(rows => rows?.map(row => row.alert_id === updated.alert_id ? updated : row) ?? null)} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

function BackLink() {
  return (
    <a href={wardHref} className="inline-flex items-center gap-2 self-start text-sm text-secondary hover:text-primary">
      <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" /> Ward overview
    </a>
  )
}


function ObservationChart({points,now,alerts}:{points:{t:number;score:number}[];now:number;alerts:Alert[]}) {
  const x=(t:number)=>40+Math.max(0,Math.min(1,(t-(now-HISTORY_MS))/HISTORY_MS))*552
  const y=(v:number)=>216-Math.max(0,Math.min(10,v))*19.2
  const valid=points.filter(p=>Number.isFinite(p.t)&&Number.isFinite(p.score)&&p.t>=now-HISTORY_MS&&p.t<=now)
  if(!valid.length) return <div className="record-chart-empty"><strong>No observations received yet</strong><p>Start an observation at this patient's bedside to see the trend.</p></div>
  return <svg className="record-chart" viewBox="0 0 616 248" role="img" aria-label="Observed cue scores during the last ten minutes">
    {[0,2,4,6,8,10].map(v=><g key={v}><line x1="40" x2="592" y1={y(v)} y2={y(v)} stroke="var(--c-line)" /><text x="28" y={y(v)+4} textAnchor="end" fill="var(--c-text-3)" fontSize="11">{v}</text></g>)}
    {timeTicks(now).map(t=><text key={t} x={x(t)} y="238" textAnchor="middle" fill="var(--c-text-3)" fontSize="10">{hhmm(t)}</text>)}
    <line x1="40" x2="592" y1={y(PAIN_FROM)} y2={y(PAIN_FROM)} stroke="var(--c-line-strong)" strokeDasharray="4 4"/>
    {alerts.filter(a=>Date.parse(a.created_at)>=now-HISTORY_MS&&Date.parse(a.created_at)<=now).map(a=><line key={a.alert_id} x1={x(Date.parse(a.created_at))} x2={x(Date.parse(a.created_at))} y1="24" y2="216" stroke="var(--c-attention-text)" strokeWidth="1.5"><title>{a.explanation}</title></line>)}
    <polyline points={valid.map(p=>x(p.t)+','+y(p.score)).join(' ')} fill="none" stroke="var(--c-accent-text)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
    <circle cx={x(valid[valid.length-1].t)} cy={y(valid[valid.length-1].score)} r="3" fill="var(--c-accent-text)"/>
  </svg>
}


function FeedbackControl({alert,onSaved}:{alert:Alert;onSaved:(a:Alert)=>void}) {
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  if(alert.source==='patient_request') return <span className="text-xs text-muted">Not an AI assessment</span>
  if(alert.status!=='acked') return <span className="text-xs text-muted">Awaiting review</span>
  const labels={supported:'Concern supported',false_alarm:'False alarm',uncertain:'Unsure'}
  async function save(outcome:NonNullable<Alert['feedback']>){
    setBusy(true);setError('')
    try {onSaved(await apiRequest<Alert>('/api/alerts/'+encodeURIComponent(alert.alert_id)+'/feedback',{outcome}))}
    catch {setError('Could not save feedback. Try again.')}
    finally{setBusy(false)}
  }
  return <div className="min-w-[144px]"><select aria-label="Caregiver assessment feedback" className="w-full rounded-lg border border-line bg-card p-2 text-sm" value={alert.feedback??''} disabled={busy} onChange={e=>{const value=e.target.value as NonNullable<Alert['feedback']>;if(value)void save(value)}}><option value="">Record feedback</option>{Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>{alert.feedback_by&&<p className="mt-1 text-xs text-muted">{alert.feedback_by}</p>}{error&&<p role="alert" className="mt-1 text-xs text-attention-text">{error}</p>}</div>
}
