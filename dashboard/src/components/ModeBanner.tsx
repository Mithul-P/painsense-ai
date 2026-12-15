import { Info } from 'lucide-react'
import type { Mode } from '../hooks/useWard'
import { Button } from './Button'

// Says plainly when the screen is NOT showing real patients.
export function ModeBanner({ mode, backendUrl, onRetry }: { mode: Mode; backendUrl: string; onRetry: () => void }) {
  if (mode.kind !== 'mock') return null
  const unreachable = mode.reason === 'unreachable'
  return (
    <div className="bg-brand text-on-brand">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 text-[15px] sm:px-6 lg:px-8">
        <p className="flex items-start gap-2">
          <Info size={18} strokeWidth={2} className="mt-[3px] shrink-0" aria-hidden="true" />
          {unreachable
            ? `The backend at ${backendUrl} is not reachable. These are sample patients, not real ones.`
            : 'Demo mode. These are sample patients, not real ones.'}
        </p>
        {unreachable && (
          <Button kind="secondary" size="sm" onClick={onRetry}>
            Try the backend again
          </Button>
        )}
      </div>
    </div>
  )
}
