// Asks "Are you in pain?" and how to answer, in the patient's language.
// First choice: the backend's natural voice (ElevenLabs). Fallback: the browser's own voice.

import { fetchAudio, fetchPromptAudio } from "./net";
import { PROMPT_TEXT } from "./text";
import type { HelpComing, Language } from "./types";

const SPEECH_LANG: Record<Language, string> = { en: "en-IN", ta: "ta-IN", hi: "hi-IN" };

/** Which voice spoke: the natural one (ElevenLabs), the phone's own, or none (text on screen only). */
export type VoiceUsed = "backend" | "browser" | "none";

/** Plays one clip and resolves when it has finished. */
async function playClip(ctx: AudioContext, audio: ArrayBuffer): Promise<void> {
  const running = () => ctx.state === "running";
  if (!running()) {
    // A phone that keeps the sound off may never answer. The question must not get stuck on that.
    await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 1500))]);
    if (!running()) throw new Error("the browser keeps the sound off");
  }
  const buffer = await ctx.decodeAudioData(audio);
  await new Promise<void>((resolve) => {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.onended = () => resolve();
    src.start();
    setTimeout(resolve, buffer.duration * 1000 + 500);
  });
}

/** Plays the prompt and resolves when it has finished (or after a safety timeout). */
export async function playPrompt(ctx: AudioContext | null, base: string, patientId: string, language: Language): Promise<VoiceUsed> {
  const audio = await fetchPromptAudio(base, patientId);
  if (audio && ctx) {
    try {
      await playClip(ctx, audio);
      return "backend";
    } catch (err) {
      console.warn("Could not play backend prompt audio, using browser voice", err);
    }
  }
  return speak(PROMPT_TEXT[language], language);
}

/** "Help is coming, <nurse> is on the way": the ElevenLabs clip, or the browser voice if there is none. */
export async function playHelpComing(ctx: AudioContext | null, base: string, m: HelpComing): Promise<VoiceUsed> {
  if (m.audio_url && ctx) {
    try {
      const url = /^https?:\/\//.test(m.audio_url) ? m.audio_url : base + m.audio_url;
      const audio = await fetchAudio(url);
      if (audio) {
        await playClip(ctx, audio);
        return "backend";
      }
    } catch (err) {
      console.warn("Could not play help-coming audio, using browser voice", err);
    }
  }
  return speak(m.text, m.language);
}

export function speak(text: string, language: Language): Promise<VoiceUsed> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return void setTimeout(() => resolve("none"), 3000);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = SPEECH_LANG[language];
    const voices = speechSynthesis.getVoices();
    const voice = voices.find((v) => v.lang.toLowerCase().startsWith(language));
    if (voice) u.voice = voice;
    // No voice for this language on the phone: the question is on the screen, so give the patient
    // time to read it instead of waiting for speech that never comes.
    else if (voices.length) return void setTimeout(() => resolve("none"), 3000);
    u.rate = 0.9;
    u.onend = () => resolve("browser");
    u.onerror = () => resolve("none");
    // Some browsers never fire onend; don't wait forever.
    setTimeout(() => resolve("browser"), 8000);
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}
