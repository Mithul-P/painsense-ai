import { Info } from 'lucide-react'
import { Button } from './Button'

// Says plainly that the screen is NOT showing real patients.
export function ModeBanner({ onLeave }: { onLeave?: () => void }) {
  return (
    <div className="bg-brand text-on-brand">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 text-[15px] sm:px-6 lg:px-8">
        <p className="flex items-start gap-2">
          <Info size={18} strokeWidth={2} className="mt-[3px] shrink-0" aria-hidden="true" />
          These are sample patients, not real ones.
        </p>
        {onLeave && (
          <Button kind="secondary" size="sm" onClick={onLeave}>
            Back to sign in
          </Button>
        )}
      </div>
    </div>
  )
}
