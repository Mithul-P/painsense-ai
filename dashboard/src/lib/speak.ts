import type { Language } from '../types'

// Plays a voice line: an audio file (ElevenLabs, from the backend) when there
// is one, otherwise the browser's own voice reading the text.

const SPEECH_LANG: Record<Language, string> = { en: 'en-IN', ta: 'ta-IN', hi: 'hi-IN' }

export function speakText(text: string, language: Language): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return resolve()
    const u = new SpeechSynthesisUtterance(text)
    u.lang = SPEECH_LANG[language]
    const voice = window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(language))
    if (voice) u.voice = voice
    u.rate = 0.95
    u.onend = () => resolve()
    u.onerror = () => resolve()
    setTimeout(resolve, 9000) // some browsers never fire onend
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(u)
  })
}

export async function playVoice(src: string | null, text: string, language: Language): Promise<'audio' | 'browser'> {
  if (src) {
    try {
      const audio = new Audio(src)
      await audio.play()
      await new Promise<void>((resolve) => {
        audio.onended = () => resolve()
        audio.onerror = () => resolve()
        setTimeout(resolve, 15000)
      })
      return 'audio'
    } catch {
      /* autoplay blocked or bad file: fall through to the browser voice */
    }
  }
  await speakText(text, language)
  return 'browser'
}
