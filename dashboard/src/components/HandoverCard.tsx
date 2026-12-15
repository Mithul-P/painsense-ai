import { FileText, PenLine, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { Backend } from '../api/backend'
import { LANGUAGE_LABEL } from '../lib/labels'
import type { Handover } from '../types'

interface Props {
  backend: Backend
  patientId: string
  hours?: number
  /** Fetch as soon as the card appears (the demo), instead of waiting for a click. */
  auto?: boolean
}

// The shift-handover note: Gemini reads the patient's alerts for the last
// hours and writes 2-3 sentences for the next shift, in English and in the
// patient's language. Without Gemini the backend writes a plain template.
export function HandoverCard({ backend, patientId, hours = 12, auto = false }: Props) {
  const [note, setNote] = useState<Handover | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    setError(null)
    backend
      .getHandover(patientId, hours)
      .then(setNote)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not write the note'))
      .finally(() => setLoading(false))
  }, [backend, patientId, hours])

  useEffect(() => {
    if (auto) load()
  }, [auto, load])

  return (
    <section aria-labelledby={`handover-${patientId}`} className="rounded-2xl bg-card p-5 ring-1 ring-line">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={`handover-${patientId}`} className="inline-flex items-center gap-2 text-lg leading-6 font-medium">
          <FileText size={18} strokeWidth={1.75} aria-hidden="true" /> Shift handover
        </h2>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="press inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
        >
          {note ? <RefreshCw size={15} aria-hidden="true" /> : <PenLine size={15} aria-hidden="true" />}
          {loading ? 'Writing…' : note ? 'Write again' : `Write the last ${hours} h`}
        </button>
      </div>

      {error && <p className="mt-3 text-sm text-attention-text">{error}</p>}

      {note ? (
        // Keyed on the time it was written, so each new note rises in once.
        <div key={note.generated_at} className="animate-enter mt-4 flex flex-col gap-3" aria-live="polite">
          <p className="text-[15px] leading-6">{note.summary}</p>
          {note.summary_local !== note.summary && (
            <p className="text-[15px] leading-7 text-secondary" lang={note.language}>
              {note.summary_local}
            </p>
          )}
          <p className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-muted">
            <span>{note.source === 'gemini' ? 'Written by Gemini' : 'Template (Gemini off)'}</span>
            <span>
              {note.stats.alerts} alert{note.stats.alerts === 1 ? '' : 's'} · {note.stats.confirmed} confirmed · {note.stats.open} open
            </span>
            {note.stats.median_response_s !== null && <span>median response {note.stats.median_response_s} s</span>}
            <span>also in {LANGUAGE_LABEL[note.language]}</span>
          </p>
        </div>
      ) : (
        !loading && (
          <p className="mt-3 text-sm text-secondary">
            A short note for the next shift: alerts, what was seen, how fast staff responded, and what is still open.
          </p>
        )
      )}
    </section>
  )
}
