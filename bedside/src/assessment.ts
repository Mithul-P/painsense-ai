import { ALL_REASONS, FACE_REASONS, BODY_REASONS, SOUND_REASONS, type Signals, type Cues, type ReasonCode } from "./types";
import type { Availability } from "./fusion";

export const OBSERVATION_MS = 10_000;
export type AssessmentStatus = "review" | "watch" | "low" | "uncertain";
export interface Observation { score: number; signals: Signals; available: Availability; cues: Cues; at: number }
export interface Assessment { status: AssessmentStatus; score: number; signals: Signals; reasons: ReasonCode[]; coverage: number; duration: number; available: Availability }

const modalities = ["face","body","sound"] as const;
const reasonsFor = {face:FACE_REASONS,body:BODY_REASONS,sound:SOUND_REASONS};
const mean = (x:number[]) => x.length ? x.reduce((a,b)=>a+b,0)/x.length : 0;
const round = (x:number) => Math.round(x*10)/10;

/** Engineering screening rules, not validated diagnostic thresholds.
 * A full ten-second window is observed in memory. A single transient cue
 * cannot trigger review. A consistent strong single-modality cue may.
 * Missing data are not normal observations. */
export class ObservationWindow {
  private started: number | null = null;
  private rows: Observation[] = [];
  private previous: {at:number;score:number}[] = [];
  reset() { this.started=null; this.rows=[]; }
  progress(now:number) { return this.started === null ? 0 : Math.min(1,(now-this.started)/OBSERVATION_MS); }
  add(row: Observation): Assessment | null {
    if (this.started === null) this.started=row.at;
    this.rows.push(row);
    if (row.at-this.started < OBSERVATION_MS) return null;
    const duration=(row.at-this.started)/1000;
    const rows=this.rows;
    this.reset();
    // At 4 Hz expect roughly 40 samples. Don't infer calm from throttled tabs.
    const valid = rows.filter(r=>modalities.some(k=>r.available[k]));
    const coverage = Math.min(1,valid.length/40);
    const available = Object.fromEntries(modalities.map(k=>[k,rows.filter(r=>r.available[k]).length>=28])) as Availability;
    const average = (k:keyof Signals) => mean(rows.filter(r=>r.available[k]).map(r=>r.signals[k]));
    const signals: Signals = {face:average("face"),body:average("body"),sound:average("sound")};
    const reasons = ALL_REASONS.filter(k=>rows.filter(r=>(r.cues[k]??0)>=.4).length>=8);
    const strong = (["face","sound"] as const).some(k=>rows.filter(r=>r.available[k] && r.signals[k]>=(k === "face" ? .42 : .55) && reasonsFor[k].some(reason=>(r.cues[reason]??0)>=.5)).length>=12);
    const corroborated = modalities.filter(k=>rows.filter(r=>r.available[k] && r.signals[k]>=.35 && reasonsFor[k].some(reason=>(r.cues[reason]??0)>=.4)).length>=8).length>=2;
    const elevated = valid.filter(r=>r.score>=6 && modalities.filter(k=>r.available[k] && r.signals[k]>=.30 && reasonsFor[k].some(reason=>(r.cues[reason]??0)>=.4)).length>=2).length>=12;
    const score = round(mean(valid.map(r=>r.score)));
    const adequate = coverage>=.7 && modalities.every(k=>available[k]);
    this.previous = this.previous.filter(p=>p.at>=row.at-180_000);
    if(adequate) this.previous.push({at:row.at,score});
    else this.previous=[];
    const first=this.previous[0];
    const rising=Boolean(first && row.at-first.at>=120_000 && score>=3 && score-first.score>=1.5);
    const status:AssessmentStatus = coverage>=.7 && reasons.length>0 && (strong || corroborated || elevated) ? "review" : !adequate ? "uncertain" : score>=4 || rising || (reasons.length>0 && valid.filter(r=>r.score>=4 || (r.available.body && r.signals.body>=.55)).length>=8) ? "watch" : "low";
    return {status,score,signals,reasons,coverage,duration:Math.round(duration),available};
  }
}
