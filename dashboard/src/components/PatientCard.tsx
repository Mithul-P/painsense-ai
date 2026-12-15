import { BellRing, UserRound, ScanFace, Activity, AudioLines, ArrowUpRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { patientHref } from '../hooks/useHashRoute'
import { CONDITION_LABEL, LANGUAGE_LABEL } from '../lib/labels'
import { since } from '../lib/time'
import { connectivity, type PatientLive } from '../state/ward'
import type { Alert } from '../types'
import { BedsideStatus } from './BedsideStatus'
import { Reasons } from './Reasons'
import { formatScore } from '../lib/bands'

interface Props {
  live: PatientLive
  alert?: Alert
  now: number
}

// One bed on the ward grid. The whole card is a link to the patient's detail
// page. A card with an open alert gets a solid yellow header and a thick
// yellow frame: the only yellow surface on the grid, so it is found at a glance.
export function PatientCard({ live, alert, now }: Props) {
  const { patient, lastTick } = live
  const status = connectivity(live, now)
  const quiet = status !== 'online'
  const outcome = !quiet ? lastTick?.assessment : undefined
  const incomplete = outcome?.status === 'uncertain'
  const visibleScore = !quiet && lastTick && !incomplete ? lastTick.score : null

  return (
    <a
      href={patientHref(patient.patient_id)}
      aria-label={`${patient.name}, ${patient.bed}${alert ? ', open care request' : ''}. Open details`}
      className={[
        'clinical-card patient-observation-card group flex flex-col overflow-hidden rounded-2xl bg-card transition-colors duration-150',
        alert ? 'ring-[3px] ring-attention' : 'ring-1 ring-line hover:ring-line-strong',
      ].join(' ')}
    >
      {alert && (
        <div className="flex h-10 items-center justify-between gap-3 bg-attention px-5 text-on-attention">
          <span className="inline-flex items-center gap-2 text-sm font-semibold">
            <BellRing size={16} strokeWidth={2} aria-hidden="true" /> {alert.source === "patient_request" ? "Patient needs assistance" : "Care review requested"}
          </span>
          <span className="font-mono text-sm tabular-nums">{since(alert.created_at, now)}</span>
        </div>
      )}

      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="shrink-0 rounded-xl bg-raised p-2.5 text-accent-text"><UserRound size={20} aria-hidden="true" /></span>
            <div className="min-w-0"><h3 className="truncate text-lg leading-6 font-medium">{patient.name}</h3>
            <p className="text-sm text-secondary">{patient.bed}</p></div>
          </div>
          <p className="shrink-0 pt-0.5 text-right text-[13px] leading-5 text-muted">
            {CONDITION_LABEL[patient.condition]}
            <br />
            {LANGUAGE_LABEL[patient.language]}
          </p>
        </div>

        {alert?.source === "patient_request" && <p className="text-sm font-medium text-attention-text">{alert.explanation}</p>}
        <div className="patient-outcome text-sm" data-review={outcome?.status === 'review' || outcome?.status === 'watch'}>
          <p className="font-semibold">{quiet ? 'No current observation' : outcome?.status === 'review' ? 'Possible discomfort · review' : incomplete ? 'Observation incomplete' : outcome?.status === 'watch' ? 'Elevated cues · watch closely' : outcome?.status === 'low' ? 'No strong cues observed' : 'Awaiting completed observation'}</p>
          <p className="mt-1 text-xs">{outcome ? '10-second assessment · ' + Math.round(outcome.coverage*100) + '% sample coverage' : 'Check bedside connection and patient positioning.'}</p>
        </div>
        <div className="patient-trend"><div><span className="text-xs text-secondary">Observed cue score</span><div className="mt-1 text-3xl font-semibold tabular-nums">{visibleScore === null ? '—' : formatScore(visibleScore)}<span className="ml-1 text-xs font-normal text-muted">/10</span></div></div><MiniTrend history={quiet ? [] : live.history} now={now} /></div>
        <div className="grid grid-cols-3 gap-2">
          <Signal label="Face" value={!quiet && outcome?.available.face !== false ? lastTick?.signals.face : undefined} icon={<ScanFace size={15} />} />
          <Signal label="Movement" value={!quiet && outcome?.available.body !== false ? lastTick?.signals.body : undefined} icon={<Activity size={15} />} />
          <Signal label="Sound" value={!quiet && outcome?.available.sound !== false ? lastTick?.signals.sound : undefined} icon={<AudioLines size={15} />} />
        </div>
        <div className="min-h-[60px]">
          <Reasons codes={!quiet ? lastTick?.reasons ?? [] : []} empty={quiet ? 'No current readings' : lastTick ? 'No cues detected' : 'No readings yet'} />
        </div>

        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <BedsideStatus status={status} lastTickAt={lastTick?.ts ?? null} now={now} />
          {lastTick && status === 'online' && (
            <span className="font-mono text-xs text-muted tabular-nums" title="Time since last reading">
              {since(lastTick.ts, now)} ago
            </span>
          )}
          <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-accent-text">Care record <ArrowUpRight size={14}/></span>
        </div>
      </div>
    </a>
  )
}

function Signal({ label, value, icon }: { label: string; value?: number; icon: ReactNode }) {
  const percent = value === undefined ? null : Math.round(Math.max(0, Math.min(1, value)) * 100)
  return (
    <div className="patient-signal">
      <span className="flex items-center gap-1 text-[11px] text-secondary">{icon}{label}</span>
      <span className="mt-1 block text-sm font-medium tabular-nums">{percent === null ? '—' : percent + '%'}</span>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line-strong" aria-hidden="true">
        <div className="h-full rounded-full bg-accent" style={{ width: `${percent ?? 0}%` }} />
      </div>
    </div>
  )
}


/** Real, recent readings only; no decorative or invented clinical waveform. */
function MiniTrend({history, now}:{history:PatientLive['history'];now:number}) {
  const points=history.filter(p=>Number.isFinite(p.t)&&Number.isFinite(p.score)&&p.t>=now-60_000&&p.t<=now).slice(-60)
  if(points.length<2) return <span className="text-right text-xs text-muted">Trend appears<br/>after readings</span>
  const start=points[0].t, end=points[points.length-1].t
  const span=Math.max(1,end-start)
  const line=points.map(p=>((p.t-start)/span*112+4).toFixed(1)+','+(38-Math.max(0,Math.min(10,p.score))*3.2).toFixed(1)).join(' ')
  return <div className="mini-trend"><svg viewBox="0 0 120 44" role="img" aria-label="Recent observed cue score trend" preserveAspectRatio="none"><path d="M4 38H116 M4 22H116 M4 6H116" stroke="var(--c-line-strong)" strokeDasharray="2 4" fill="none"/><polyline points={line} fill="none" stroke="var(--c-accent-text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/></svg><span>Last 60 seconds</span></div>
}
