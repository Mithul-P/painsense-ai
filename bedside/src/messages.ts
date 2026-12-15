// Builds the exact objects defined in shared/CONTRACT.md. Tests check these against
// shared/contract.schema.json, so a mistake here fails `npm test`, not the backend.

import type { Available, Confirmation, PainEvent, ReasonCode, Signals, Tick } from "./types";
import { clamp01, round } from "./util";

const cleanSignals = (s: Signals): Signals => ({
  face: round(clamp01(s.face), 2),
  body: round(clamp01(s.body), 2),
  sound: round(clamp01(s.sound), 2),
});

const cleanScore = (score: number): number => round(Math.min(10, Math.max(0, score)), 1);

export function buildTick(patientId: string, at: Date, score: number, signals: Signals, reasons: ReasonCode[], available?: Available): Tick {
  return {
    type: "tick",
    patient_id: patientId,
    ts: at.toISOString(),
    score: cleanScore(score),
    signals: cleanSignals(signals),
    reasons: [...reasons],
    ...(available && { available }),
  };
}

export function buildPainEvent(
  eventId: string,
  patientId: string,
  at: Date,
  score: number,
  signals: Signals,
  reasons: ReasonCode[],
  durationS: number,
  confirmed: Confirmation,
): PainEvent {
  return {
    event_id: eventId,
    patient_id: patientId,
    ts: at.toISOString(),
    score: cleanScore(score),
    signals: cleanSignals(signals),
    reasons: [...reasons],
    duration_s: Math.max(0, Math.round(durationS)),
    confirmed,
  };
}
