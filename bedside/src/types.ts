// TypeScript versions of the messages in shared/CONTRACT.md. If these and the contract disagree,
// the contract wins and this file must be fixed.

export type Language = "en" | "ta" | "hi";

export const FACE_REASONS = [
  "brow_lowering",
  "eye_tightening",
  "nose_wrinkle",
  "lip_raise",
  "mouth_open_tense",
] as const;
export const BODY_REASONS = ["restlessness", "guarding", "rocking"] as const;
export const SOUND_REASONS = ["groaning", "crying", "screaming", "heavy_breathing"] as const;
export const ALL_REASONS = [...FACE_REASONS, ...BODY_REASONS, ...SOUND_REASONS] as const;

export type FaceReason = (typeof FACE_REASONS)[number];
export type BodyReason = (typeof BODY_REASONS)[number];
export type SoundReason = (typeof SOUND_REASONS)[number];
export type ReasonCode = (typeof ALL_REASONS)[number];

/** Strength (0-1) of each individual cue, keyed by its reason code. */
export type Cues = Partial<Record<ReasonCode, number>>;

export interface Signals {
  face: number;
  body: number;
  sound: number;
}

/** Which senses the phone can use right now. A signal of 0 may just mean "not visible". */
export type Available = Record<keyof Signals, boolean>;

/** The patient's answer. An alert starts as "pending" while they are still being asked. */
export type Answer = "yes" | "no" | "no_response";
export type Confirmation = Answer | "pending";

export interface Patient {
  patient_id: string;
  name: string;
  bed: string;
  language: Language;
  condition: "stroke" | "dementia" | "autism" | "icu" | "other";
}

export interface AssessmentSummary {
  status: 'review' | 'watch' | 'low' | 'uncertain'
  coverage: number
  available: {face:boolean; body:boolean; sound:boolean}
}

export interface Tick {
  type: "tick";
  patient_id: string;
  ts: string;
  score: number;
  signals: Signals;
  reasons: ReasonCode[];
  available?: Available;
  assessment?: AssessmentSummary
}

export interface PainEvent {
  /** Made here. The alert gets the same id, and a repeated event never makes a second alert. */
  event_id: string;
  patient_id: string;
  ts: string;
  score: number;
  signals: Signals;
  reasons: ReasonCode[];
  duration_s: number;
  confirmed: Confirmation;
}

/** Backend -> phone, when a caregiver acknowledges this patient's alert (shared/CONTRACT.md). */
export interface HelpComing {
  type: "help_coming";
  patient_id: string;
  alert_id: string;
  acked_by: string;
  language: Language;
  text: string;
  audio_url: string | null;
  ts: string;
}
