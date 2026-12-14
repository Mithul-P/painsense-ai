import { Info } from 'lucide-react'
import type { Mode } from '../hooks/useWard'

// Says plainly when the screen is NOT showing real patients. Neutral blue,
// not yellow: yellow means a patient needs help, and this does not.
export function ModeBanner({ mode, backendUrl, onRetry }: { mode: Mode; backendUrl: string; onRetry: () => void }) {
  if (mode.kind !== 'mock') return null
  return (
    <div className="border-b border-line bg-card">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3 lg:px-8">
        <p className="flex items-center gap-2 text-sm text-primary">
          <Info size={16} strokeWidth={1.5} className="shrink-0 text-accent-text" aria-hidden="true" />
          {mode.reason === 'configured'
            ? 'Demo mode: simulated patients from the shared sample data. Nothing is sent to a backend.'
            : `Backend at ${backendUrl} is not reachable. Showing simulated demo patients, not real ones.`}
        </p>
        {mode.reason === 'unreachable' && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex h-8 items-center rounded-lg px-3 text-sm text-primary ring-1 ring-line-strong transition-colors duration-150 hover:bg-raised"
          >
            Try the backend again
          </button>
        )}
      </div>
    </div>
  )
}
