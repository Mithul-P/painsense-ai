import { AudioLines, PersonStanding, ScanFace } from 'lucide-react'
import { reasonLabel, reasonSource, type ReasonSource } from '../lib/reasons'

const SOURCE_ICON: Record<ReasonSource, typeof ScanFace> = {
  face: ScanFace,
  body: PersonStanding,
  sound: AudioLines,
}

const SOURCE_NAME: Record<ReasonSource, string> = { face: 'Face', body: 'Body', sound: 'Sound' }

/** Reason codes as readable chips, each marked with where the cue came from. */
export function Reasons({ codes, empty = 'No pain cues' }: { codes: string[]; empty?: string }) {
  if (!codes.length) return <p className="text-sm text-muted">{empty}</p>
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Pain cues">
      {codes.map((code) => {
        const src = reasonSource(code)
        const Icon = src ? SOURCE_ICON[src] : null
        return (
          <li key={code} className="inline-flex h-7 items-center gap-1.5 rounded-md bg-raised px-2 text-[13px] leading-5 text-primary">
            {Icon && <Icon size={14} strokeWidth={1.5} className="text-muted" aria-label={SOURCE_NAME[src!]} />}
            {reasonLabel(code)}
          </li>
        )
      })}
    </ul>
  )
}
