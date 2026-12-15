// "Live analysis": says in plain words what each sense notices right now, and keeps a short list
// of what changed. Pure code; it only describes the score and never changes it.

import { CONFIG } from "./config";
import { REASON_LABEL } from "./text";
import { BODY_REASONS, FACE_REASONS, SOUND_REASONS, type Available, type Cues, type ReasonCode } from "./types";

export type Sense = "face" | "body" | "sound";
export const SENSES: readonly Sense[] = ["face", "body", "sound"];

const CODES: Record<Sense, readonly ReasonCode[]> = { face: FACE_REASONS, body: BODY_REASONS, sound: SOUND_REASONS };
const MISSING: Record<Sense, string> = { face: "Not in the picture", body: "Shoulders not in the picture", sound: "Not heard" };

export interface LiveInput {
  cues: Cues;
  available: Available;
  /** False while the relaxed face is still being learned. */
  faceLearned: boolean;
  soundReady: boolean;
  /** An ordinary sound in the room, such as "Talking", or "" when it is quiet. */
  heard: string;
  /** What an ordinary face is doing, such as "Smiling", or "". */
  expression?: string;
  /** The head is turned to the side, so the face cannot be read. */
  turned?: boolean;
}

/** The face signs with their strength, the strongest first: "Brows pulled down 80%, Eyes squeezed 55%". */
export function faceDetail(cues: Cues): string {
  return FACE_REASONS.filter((c) => (cues[c] ?? 0) >= CONFIG.fusion.reasonThreshold)
    .sort((a, b) => cues[b]! - cues[a]!)
    .map((c) => `${REASON_LABEL[c]} ${Math.round(cues[c]! * 100)}%`)
    .join(", ");
}

/** One short line per sense. */
export function describeSenses(x: LiveInput): Record<Sense, string> {
  const line = (sense: Sense): string => {
    if (sense === "sound" && !x.soundReady) return "Starting to listen";
    if (sense === "face" && x.turned) return "Head turned away, so the face is not scored";
    if (!x.available[sense]) return MISSING[sense];
    if (sense === "face" && !x.faceLearned) return "Learning the relaxed face";
    const signs = CODES[sense].filter((c) => (x.cues[c] ?? 0) >= CONFIG.fusion.reasonThreshold).map((c) => REASON_LABEL[c]);
    if (signs.length) return signs.join(", ");
    return sense === "face" ? x.expression || "Relaxed" : sense === "body" ? "Calm" : x.heard || "Quiet";
  };
  return { face: line("face"), body: line("body"), sound: line("sound") };
}

export interface LiveEntry {
  at: number;
  sense: Sense;
  text: string;
}

/** The last changes, newest first. A change counts once it has lasted a moment, so the list does not flicker. */
export class LiveLog {
  entries: LiveEntry[] = [];
  private shown: Partial<Record<Sense, string>> = {};
  private next: Partial<Record<Sense, { text: string; since: number }>> = {};

  constructor(private holdMs = 700, private max = 6) {}

  /** Returns true when the list changed. `now` is wall-clock time (ms). */
  update(lines: Record<Sense, string>, now: number): boolean {
    let changed = false;
    for (const sense of SENSES) {
      const text = lines[sense];
      if (text === this.shown[sense]) {
        delete this.next[sense];
        continue;
      }
      const waiting = this.next[sense];
      if (!waiting || waiting.text !== text) this.next[sense] = { text, since: now };
      else if (now - waiting.since >= this.holdMs) {
        this.shown[sense] = text;
        delete this.next[sense];
        this.entries = [{ at: now, sense, text }, ...this.entries].slice(0, this.max);
        changed = true;
      }
    }
    return changed;
  }
}
