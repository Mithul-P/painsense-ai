import type { ReasonCode } from '../types'

interface Props {
  /** Reason codes from the latest reading or the alert. */
  reasons: readonly string[]
  /** Optional score shown in the corner tag. */
  score?: number | null
  className?: string
}

// A quiet drawing of face landmarks, like the points MediaPipe tracks. The
// cues the face model reported light up in coral at the place they happen
// (brows, eyes, nose, mouth). Sound cues draw small waves by the ear, movement
// cues a curve by the shoulder. Nothing else moves, so the lit parts are the
// story at a glance.
const FACE: Record<string, ReasonCode[]> = {
  brows: ['brow_lowering'],
  eyes: ['eye_tightening'],
  nose: ['nose_wrinkle'],
  mouth: ['lip_raise', 'mouth_open_tense'],
}
const SOUND: ReasonCode[] = ['groaning', 'crying', 'screaming', 'heavy_breathing']
const BODY: ReasonCode[] = ['restlessness', 'guarding', 'rocking']

const DOTS: [number, number][] = [
  [130, 26], [100, 32], [160, 32], [76, 48], [184, 48], [64, 76], [196, 76], [60, 108], [200, 108],
  [66, 140], [194, 140], [80, 166], [180, 166], [102, 186], [158, 186], [130, 194],
  [130, 96], [130, 112], [123, 126], [137, 126], [110, 160], [130, 164], [150, 160],
  [94, 98], [106, 98], [154, 98], [166, 98],
]

export function FaceMesh({ reasons, score, className }: Props) {
  const has = (codes: ReasonCode[]) => codes.some((c) => reasons.includes(c))
  const lit = 'stroke-attention-text'
  const dim = 'stroke-line-strong'
  const brows = has(FACE.brows)
  const eyes = has(FACE.eyes)
  const nose = has(FACE.nose)
  const mouth = has(FACE.mouth)
  const sound = has(SOUND)
  const body = has(BODY)

  const part = (on: boolean) => [on ? lit : dim, 'transition-[stroke] duration-[var(--dur-settle)] ease-out'].join(' ')

  return (
    <svg viewBox="0 0 260 230" className={className} role="img" aria-label="Face landmarks with the cues seen right now highlighted">
      <g className="fill-accent-text" opacity="0.35">
        {DOTS.map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="1.7" />
        ))}
      </g>
      <path d="M130 26 Q194 26 200 108 Q196 182 130 194 Q64 182 60 108 Q66 26 130 26Z" fill="none" className="stroke-line-strong" />

      <g fill="none" strokeWidth="1.8" strokeLinecap="round">
        {/* brows: lowered and drawn together when lit */}
        <path d={brows ? 'M84 76 Q100 84 116 82' : 'M84 72 Q100 66 116 70'} className={part(brows)} />
        <path d={brows ? 'M144 82 Q160 84 176 76' : 'M144 70 Q160 66 176 72'} className={part(brows)} />
        {/* eyes: squeezed into lines when lit */}
        <path d={eyes ? 'M90 98 Q100 94 110 98' : 'M90 98 Q100 90 110 98 Q100 104 90 98'} className={part(eyes)} />
        <path d={eyes ? 'M150 98 Q160 94 170 98' : 'M150 98 Q160 90 170 98 Q160 104 150 98'} className={part(eyes)} />
        {/* nose */}
        <path d={nose ? 'M124 112 Q130 106 136 112 M126 124 Q130 128 134 124' : 'M130 100 L130 122 M124 126 Q130 130 136 126'} className={part(nose)} />
        {/* mouth: pulled tense when lit */}
        <path d={mouth ? 'M110 162 Q130 150 150 162' : 'M112 160 Q130 168 148 160'} className={part(mouth)} />
      </g>

      {brows && (
        <g className="fill-attention-text animate-enter">
          <circle cx="84" cy="76" r="2.6" />
          <circle cx="116" cy="82" r="2.6" />
          <circle cx="144" cy="82" r="2.6" />
          <circle cx="176" cy="76" r="2.6" />
        </g>
      )}

      {sound && (
        <g fill="none" strokeWidth="1.6" strokeLinecap="round" className="stroke-attention-text animate-enter">
          <path d="M212 96 Q220 108 212 120" />
          <path d="M222 88 Q234 108 222 128" opacity="0.6" />
        </g>
      )}
      {body && (
        <path d="M44 214 Q70 196 100 206" fill="none" strokeWidth="1.6" strokeLinecap="round" className="stroke-attention-text animate-enter" />
      )}

      {score != null && (
        <g>
          <rect x="176" y="180" width="78" height="42" rx="8" className="fill-card stroke-line" />
          <text x="188" y="197" className="fill-muted" fontSize="10">
            score
          </text>
          <text x="188" y="213" className={score >= 6 ? 'fill-attention-text' : 'fill-primary'} fontSize="16" fontWeight="500">
            {score.toFixed(1)}
          </text>
          <text x="220" y="213" className="fill-muted" fontSize="10">
            /10
          </text>
        </g>
      )}
    </svg>
  )
}
