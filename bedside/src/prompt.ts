// Asks "Are you in pain? Blink twice for yes" in the patient's language.
// First choice: the backend's natural voice (ElevenLabs). Fallback: the browser's own voice.

import { fetchPromptAudio } from "./net";
import type { Language } from "./types";

// Exact texts from shared/CONTRACT.md.
export const PROMPT_TEXT: Record<Language, string> = {
  en: "Are you in pain? Blink twice for yes.",
  ta: "உங்களுக்கு வலிக்கிறதா? ஆம் என்றால் இரண்டு முறை கண் சிமிட்டுங்கள்.",
  hi: "क्या आपको दर्द हो रहा है? हाँ के लिए दो बार पलकें झपकाइए।",
};

const SPEECH_LANG: Record<Language, string> = { en: "en-IN", ta: "ta-IN", hi: "hi-IN" };

/** Plays the prompt and resolves when it has finished (or after a safety timeout). */
export async function playPrompt(ctx: AudioContext | null, base: string, patientId: string, language: Language): Promise<"elevenlabs" | "browser" | "unavailable"> {
  const audio = await fetchPromptAudio(base, patientId);
  if (audio && ctx) {
    try {
      if (ctx.state === "suspended") await Promise.race([ctx.resume(), new Promise<void>((_,reject)=>setTimeout(()=>reject(new Error("Audio unavailable")),1500))]);
      if (ctx.state !== "running") throw new Error("Audio unavailable");
      const buffer = await ctx.decodeAudioData(audio);
      await new Promise<void>((resolve) => {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.onended = () => resolve();
        src.start();
        setTimeout(resolve, buffer.duration * 1000 + 500);
      });
      return "elevenlabs";
    } catch (err) {
      console.warn("Could not play backend prompt audio, using browser voice", err);
    }
  }
  return await speak(PROMPT_TEXT[language], language) ? "browser" : "unavailable";
}

function speak(text: string, language: Language): Promise<boolean> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve(false);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = SPEECH_LANG[language];
    const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(language));
    if (!voice && language !== "en") return resolve(false);
    if (voice) u.voice = voice;
    u.rate = 0.9;
    u.onend = () => resolve(true);
    u.onerror = () => resolve(false);
    // Some browsers never fire onend (or have no voice for Tamil); don't wait forever.
    setTimeout(() => { speechSynthesis.cancel(); resolve(false); }, 8000);
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}
