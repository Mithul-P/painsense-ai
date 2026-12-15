import { useCallback, useEffect, useRef, useState } from 'react'
import type { Alert, Patient } from '../types'

// Makes alerts audible, because nurses often are not looking at the screen.
//
//  1. A short two-tone chime (Web Audio), so the alert is noticed.
//  2. The alert's audio_url (ElevenLabs voice) if the backend sent one;
//     otherwise the browser's own voice (speechSynthesis) reads
//     "<bed>, <name>. <explanation>".
//  3. Every REMIND_MS an alert is still open, it is announced again.
//
// Browsers block sound until the user has interacted with the page once
// (the autoplay policy). Until then `needsUnlock` is true and the UI shows
// a "Turn on sound" button; alerts that arrive before that are queued and
// played as soon as sound is enabled.

export const REMIND_MS = 60_000

export function speechText(alert: Alert, patient?: Patient): string {
  const who = patient ? `${patient.bed.replace(/\s*·\s*/g, ', ')}, ${patient.name}. ` : ''
  return who + alert.explanation
}

interface Options {
  enabled: boolean
  audioSrc: (url: string) => string
  patientFor: (id: string) => Patient | undefined
}

export function useAnnouncer(open: Alert[], { enabled, audioSrc, patientFor }: Options) {
  const [unlocked, setUnlocked] = useState(() => hasUserActivation())
  const ctxRef = useRef<AudioContext | null>(null)
  const lastSpoken = useRef(new Map<string, number>())
  const queue = useRef<Alert[]>([])
  const playing = useRef(false)

  const chime = useCallback(() => {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return Promise.resolve()
    const ctx = (ctxRef.current ??= new Ctx())
    void ctx.resume()
    const t = ctx.currentTime
    ;[880, 660].forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, t + i * 0.22)
      gain.gain.exponentialRampToValueAtTime(0.25, t + i * 0.22 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.22 + 0.2)
      osc.connect(gain).connect(ctx.destination)
      osc.start(t + i * 0.22)
      osc.stop(t + i * 0.22 + 0.21)
    })
    return new Promise<void>((r) => setTimeout(r, 480))
  }, [])

  const speak = useCallback((text: string) => {
    return new Promise<void>((resolve) => {
      if (!('speechSynthesis' in window)) return resolve()
      const u = new SpeechSynthesisUtterance(text)
      u.lang = 'en-IN'
      u.rate = 0.95
      u.onend = () => resolve()
      u.onerror = () => resolve()
      window.speechSynthesis.speak(u)
    })
  }, [])

  const announce = useCallback(
    async (alert: Alert) => {
      await chime()
      if (alert.audio_url) {
        try {
          const audio = new Audio(audioSrc(alert.audio_url))
          await audio.play()
          await new Promise<void>((r) => {
            audio.onended = () => r()
            audio.onerror = () => r()
          })
          return
        } catch {
          // Clip missing or blocked: fall through to the browser voice.
        }
      }
      await speak(speechText(alert, patientFor(alert.patient_id)))
    },
    [audioSrc, chime, patientFor, speak],
  )

  const drain = useCallback(async () => {
    if (playing.current) return
    playing.current = true
    while (queue.current.length) {
      const next = queue.current.shift()!
      // Some browsers never say that they finished speaking. The next alert must not wait for that.
      await Promise.race([announce(next).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 25_000))])
    }
    playing.current = false
  }, [announce])

  // Decide which open alerts need announcing: new ones, and reminders.
  useEffect(() => {
    const check = () => {
      const now = Date.now()
      const openIds = new Set(open.map((a) => a.alert_id))
      for (const id of lastSpoken.current.keys()) if (!openIds.has(id)) lastSpoken.current.delete(id)
      queue.current = queue.current.filter((a) => openIds.has(a.alert_id))
      // While muted nothing is marked as spoken, so turning sound back on
      // announces every alert that is still open.
      if (enabled) {
        for (const a of open) {
          const last = lastSpoken.current.get(a.alert_id)
          if (last === undefined || now - last >= REMIND_MS) {
            lastSpoken.current.set(a.alert_id, now)
            if (!queue.current.some((q) => q.alert_id === a.alert_id)) queue.current.push(a)
          }
        }
      }
      if (enabled && unlocked) void drain()
    }
    check()
    const id = setInterval(check, 5000)
    return () => clearInterval(id)
  }, [open, enabled, unlocked, drain])

  // Turning sound off stops anything mid-sentence.
  useEffect(() => {
    if (!enabled) {
      queue.current = []
      lastSpoken.current.clear()
      if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    }
  }, [enabled])

  /** Must run inside a click handler: that click is what unlocks audio. */
  const unlock = useCallback(() => {
    const Ctx = window.AudioContext
    if (Ctx) {
      ctxRef.current ??= new Ctx()
      void ctxRef.current.resume()
    }
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance('Sound on')
      u.volume = 0.6
      window.speechSynthesis.speak(u)
    }
    setUnlocked(true)
  }, [])

  // Any click or key anywhere also counts as the unlocking gesture.
  useEffect(() => {
    if (unlocked) return
    const on = () => setUnlocked(true)
    window.addEventListener('pointerdown', on, { once: true })
    window.addEventListener('keydown', on, { once: true })
    return () => {
      window.removeEventListener('pointerdown', on)
      window.removeEventListener('keydown', on)
    }
  }, [unlocked])

  return { needsUnlock: enabled && !unlocked, unlock }
}

function hasUserActivation(): boolean {
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation
  return Boolean(ua?.hasBeenActive)
}
