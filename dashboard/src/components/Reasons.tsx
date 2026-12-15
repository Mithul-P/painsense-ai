import { MODELS } from '../lib/models'
import { reasonLabel, reasonSource, type ReasonSource } from '../lib/reasons'
import { SOURCE_ICON } from './SignalBars'

const SOURCE_NAME: Record<ReasonSource, string> = { face: 'Face', body: 'Movement', sound: 'Sound' }

interface Props {
  codes: string[]
  empty?: string
  /** Cues from this model stand out; the rest step back. */
  highlight?: ReasonSource | null
  onHighlight?: (source: ReasonSource | null) => void
  /** Alert card: one labelled group per model, so "which model saw it" is clear. */
  grouped?: boolean
}

function Chip({ code, i, highlight, onHighlight }: { code: string; i: number } & Pick<Props, 'highlight' | 'onHighlight'>) {
  const src = reasonSource(code)
  const Icon = src ? SOURCE_ICON[src] : null
  const dim = highlight != null && src !== highlight
  return (
    <li
      // New chips rise in, a little after each other; existing ones stay put.
      className={[
        'animate-enter inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] leading-5',
        'transition-colors duration-[var(--dur-feedback)] ease-out',
        highlight != null && !dim ? 'bg-line-strong text-primary' : 'bg-raised',
        dim ? 'text-muted' : 'text-primary',
      ].join(' ')}
      style={{ '--i': i } as React.CSSProperties}
      onMouseEnter={onHighlight && src ? () => onHighlight(src) : undefined}
      onMouseLeave={onHighlight ? () => onHighlight(null) : undefined}
    >
      {Icon && <Icon size={14} strokeWidth={1.5} className="text-muted" aria-label={SOURCE_NAME[src!]} />}
      {reasonLabel(code)}
    </li>
  )
}

/** Reason codes as readable chips, each marked with the model that saw it. */
export function Reasons({ codes, empty = 'No pain cues', highlight = null, onHighlight, grouped = false }: Props) {
  if (!codes.length) return <p className="text-sm text-muted">{empty}</p>

  if (!grouped) {
    return (
      <ul className="flex flex-wrap gap-1.5" aria-label="Pain cues">
        {codes.map((code, i) => (
          <Chip key={code} code={code} i={i} highlight={highlight} onHighlight={onHighlight} />
        ))}
      </ul>
    )
  }

  let i = 0
  const groups = MODELS.map((m) => ({ m, items: codes.filter((c) => reasonSource(c) === m.source) })).filter((g) => g.items.length)
  const other = codes.filter((c) => reasonSource(c) === null)
  return (
    <div className="flex flex-col gap-2" aria-label="Pain cues by model">
      {groups.map(({ m, items }) => (
        <div key={m.source}>
          <p className="mb-1 text-xs text-muted">
            {m.name} · {m.model}
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {items.map((code) => (
              <Chip key={code} code={code} i={i++} highlight={highlight} onHighlight={onHighlight} />
            ))}
          </ul>
        </div>
      ))}
      {other.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {other.map((code) => (
            <Chip key={code} code={code} i={i++} highlight={highlight} onHighlight={onHighlight} />
          ))}
        </ul>
      )}
    </div>
  )
}
