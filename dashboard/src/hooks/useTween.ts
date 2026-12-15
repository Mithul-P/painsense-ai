import { useEffect, useRef, useState } from 'react'

// A number that glides to its new value instead of jumping (unslop: "a changed
// number tweens"). Uses the same ease-out feel as the CSS curve, and snaps at
// once for people who ask for reduced motion.

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const easeOut = (t: number) => 1 - Math.pow(1 - t, 4)

export function useTween(target: number | null, ms = 400): number | null {
  const [shown, setShown] = useState(target)
  const from = useRef(target)
  const raf = useRef<number | null>(null)

  useEffect(() => {
    if (raf.current !== null) cancelAnimationFrame(raf.current)
    const start = from.current
    if (target === null || start === null || reducedMotion() || start === target) {
      from.current = target
      setShown(target)
      return
    }
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms)
      const v = start + (target - start) * easeOut(p)
      from.current = v
      setShown(v)
      raf.current = p < 1 ? requestAnimationFrame(tick) : null
    }
    raf.current = requestAnimationFrame(tick)
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current)
    }
  }, [target, ms])

  return shown
}
