// Asks "Are you in pain? Blink twice for yes" in the patient's language.
// First choice: the backend's natural voice (ElevenLabs). Fallback: the browser's own voice.

import { fetchPromptAudio } from "./net";
import { resumeAudio } from "./sound";
import type { HelpComing, Language } from "./types";

// Exact texts from shared/CONTRACT.md.
export const PROMPT_TEXT: Record<Language, string> = {
  en: "Are you in pain? Blink twice for yes.",
  ta: "உங்களுக்கு வலிக்கிறதா? ஆம் என்றால் இரண்டு முறை கண் சிமிட்டுங்கள்.",
  hi: "क्या आपको दर्द हो रहा है? हाँ के लिए दो बार पलकें झपकाइए।",
};

const SPEECH_LANG: Record<Language, string> = { en: "en-IN", ta: "ta-IN", hi: "hi-IN" };

/** Plays the prompt and resolves when it has finished (or after a safety timeout). */
export async function playPrompt(ctx: AudioContext | null, base: string, patientId: string, language: Language): Promise<"backend" | "browser"> {
  const audio = await fetchPromptAudio(base, patientId);
  if (audio && ctx) {
    try {
      if (!(await resumeAudio(ctx))) throw new Error("audio is muted by the browser");
      const buffer = await ctx.decodeAudioData(audio);
      await new Promise<void>((resolve) => {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.onended = () => resolve();
        src.start();
        setTimeout(resolve, buffer.duration * 1000 + 500);
      });
      return "backend";
    } catch (err) {
      console.warn("Could not play backend prompt audio, using browser voice", err);
    }
  }
  await speak(PROMPT_TEXT[language], language);
  return "browser";
}

/** "Help is coming, <nurse> is on the way": the ElevenLabs clip, or the browser voice if there is none. */
export async function playHelpComing(ctx: AudioContext | null, base: string, m: HelpComing): Promise<"backend" | "browser"> {
  if (m.audio_url && ctx) {
    try {
      const url = /^https?:\/\//.test(m.audio_url) ? m.audio_url : base + m.audio_url;
      const res = await fetch(url);
      if (res.ok) {
        if (!(await resumeAudio(ctx))) throw new Error("audio is muted by the browser");
        const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
        await new Promise<void>((resolve) => {
          const src = ctx.createBufferSource();
          src.buffer = buffer;
          src.connect(ctx.destination);
          src.onended = () => resolve();
          src.start();
          setTimeout(resolve, buffer.duration * 1000 + 500);
        });
        return "backend";
      }
    } catch (err) {
      console.warn("Could not play help-coming audio, using browser voice", err);
    }
  }
  await speak(m.text, m.language);
  return "browser";
}

function speak(text: string, language: Language): Promise<void> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = SPEECH_LANG[language];
    const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(language));
    if (voice) u.voice = voice;
    u.rate = 0.9;
    const done = () => resolve();
    u.onend = done;
    u.onerror = done;
    // Some browsers never fire onend (or have no voice for Tamil); don't wait forever.
    setTimeout(done, 8000);
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}
