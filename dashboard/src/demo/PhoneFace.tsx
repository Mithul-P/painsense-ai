interface Props {
  /** 0-1 strength of facial pain cues. */
  face: number
  /** 0-1 body movement: drives a sway. */
  body: number
  /** 0-1 sound: drives the sound bars. */
  sound: number
  faceVisible: boolean
  eyesClosed: boolean
  /** Seconds, only used to animate the sway and sound bars. */
  t: number
}

// A drawn stand-in for the camera view: what the models "see". Brows lower,
// eyes squeeze and the mouth tightens as the face signal rises; the head sways
// with body movement; bars show sound. No real video is ever shown or sent.
export function PhoneFace({ face, body, sound, faceVisible, eyesClosed, t }: Props) {
  const f = Math.min(1, Math.max(0, face))
  const sway = Math.sin(t * 2.1) * body * 9
  const eyeRy = eyesClosed ? 0.6 : 5.5 - 4.2 * f
  const browDrop = 7 * f
  const mouth = 4 + 8 * f // downward curve when in pain
  const bars = [0.55, 0.9, 0.7, 1, 0.6].map((k, i) => 4 + 30 * sound * k * (0.65 + 0.35 * Math.abs(Math.sin(t * 3 + i))))

  return (
    <svg viewBox="0 0 200 200" className="h-auto w-full" role="img" aria-label={faceVisible ? 'Patient face as seen by the face model' : 'Patient turned away from the camera'}>
      <rect width="200" height="200" rx="16" className="fill-raised" />
      <g transform={`rotate(${sway.toFixed(1)} 100 150)`} style={{ transition: 'transform 900ms ease-in-out' }}>
        {/* shoulders */}
        <path d="M45 196c4-30 26-44 55-44s51 14 55 44" className="fill-line-strong" />
        {faceVisible ? (
          <g style={{ transition: 'all 600ms ease-out' }}>
            <circle cx="100" cy="88" r="46" className="fill-card stroke-line-strong" strokeWidth="2" />
            <path d="M58 78c4-30 22-40 42-40s38 10 42 40c-10-12-24-18-42-18s-32 6-42 18z" className="fill-line-strong" />
            {/* brows: inner ends drop as the face signal rises */}
            <path d={`M70 ${70} L90 ${70 + browDrop}`} className="stroke-primary" strokeWidth="3.5" strokeLinecap="round" />
            <path d={`M130 ${70} L110 ${70 + browDrop}`} className="stroke-primary" strokeWidth="3.5" strokeLinecap="round" />
            {/* eyes */}
            <ellipse cx="81" cy={86 + browDrop / 3} rx="7" ry={eyeRy} className="fill-primary" />
            <ellipse cx="119" cy={86 + browDrop / 3} rx="7" ry={eyeRy} className="fill-primary" />
            {/* mouth */}
            <path d={`M84 ${116 + mouth / 2} Q100 ${116 - mouth / 2} 116 ${116 + mouth / 2}`} fill="none" className="stroke-primary" strokeWidth="3" strokeLinecap="round" />
            {/* face-landmark dots, as in the bedside debug view */}
            {[[70, 70], [90, 70 + browDrop], [110, 70 + browDrop], [130, 70], [81, 86], [119, 86], [84, 116], [116, 116], [100, 100]].map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r="2" className="fill-accent-text" opacity="0.8" />
            ))}
          </g>
        ) : (
          <g>
            <circle cx="100" cy="88" r="46" className="fill-line-strong" />
            <text x="100" y="92" textAnchor="middle" className="fill-secondary" fontSize="11">
              face not in view
            </text>
          </g>
        )}
      </g>
      {/* sound bars */}
      <g transform="translate(150 28)">
        {bars.map((h, i) => (
          <rect key={i} x={i * 7} y={36 - h} width="4" height={h} rx="2" className="fill-accent-text" opacity={sound > 0.1 ? 1 : 0.35} style={{ transition: 'all 400ms ease-out' }} />
        ))}
      </g>
    </svg>
  )
}
