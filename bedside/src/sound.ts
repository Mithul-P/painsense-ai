// Microphone -> 16 kHz mono -> YAMNet (TensorFlow.js) -> sound cues.
// Audio is processed in memory on the phone and never sent anywhere.

import * as tf from "@tensorflow/tfjs";
import { CONFIG } from "./config";
import { resample, soundCues } from "./soundScore";
import type { SoundReason } from "./types";

// Official YAMNet TF.js model, published by Google on Kaggle Models (formerly TF Hub).
// The tfhub.dev address redirects to Kaggle's storage, and `fromTFHub` adds the right file names.
export const YAMNET_URL = "https://tfhub.dev/google/tfjs-model/yamnet/tfjs/1";

// Collects raw microphone samples on the audio thread and posts them to the page in chunks.
const WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) { this.buf.push(ch.slice()); this.n += ch.length; }
    if (this.n >= 2048) {
      const out = new Float32Array(this.n); let o = 0;
      for (const b of this.buf) { out.set(b, o); o += b.length; }
      this.port.postMessage(out, [out.buffer]); this.buf = []; this.n = 0;
    }
    return true;
  }
}
registerProcessor("painsense-capture", Capture);
`;

/** Resumes a suspended AudioContext, giving up after `ms` instead of waiting forever
 *  (Chrome leaves the promise pending when no tap allows audio). */
export async function resumeAudio(ctx: AudioContext, ms = 1500): Promise<boolean> {
  if (ctx.state === "running") return true;
  await Promise.race([ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
  return (ctx.state as string) === "running";
}

export interface SoundResult {
  signal: number;
  /** Loudness of the last window, 0-1 (RMS scaled so normal speech near the phone is ~0.3-0.6). */
  level: number;
  cues: Record<SoundReason, number>;
  at: number;
}

export class SoundAnalyzer {
  private model: tf.GraphModel | null = null;
  private ctx: AudioContext | null = null;
  private ring = new Float32Array(CONFIG.sound.windowSamples);
  private filled = 0;
  private pending = new Float32Array(0);
  private timer: number | undefined;
  private busy = false;
  latest: SoundResult = { signal: 0, level: 0, cues: { groaning: 0, crying: 0, screaming: 0, heavy_breathing: 0 }, at: 0 };
  onResult: ((r: SoundResult) => void) | null = null;

  async load(): Promise<void> {
    await tf.ready();
    this.model = await tf.loadGraphModel(YAMNET_URL, { fromTFHub: true });
    // Warm up once so the first real window isn't slow.
    tf.tidy(() => this.model!.execute(tf.zeros([CONFIG.sound.windowSamples])));
  }

  /**
   * `ctx` must be created inside the Start tap (before any await), because browsers keep an
   * AudioContext made later muted: the microphone then delivers nothing and the voice is silent.
   */
  async start(stream: MediaStream, ctx: AudioContext): Promise<AudioContext> {
    this.ctx = ctx;
    if (ctx.state === "suspended") await resumeAudio(ctx);
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const src = this.ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(this.ctx, "painsense-capture", { channelCount: 1, channelCountMode: "explicit" });
    const rate = this.ctx.sampleRate;
    node.port.onmessage = (e: MessageEvent<Float32Array>) => this.push(e.data, rate);
    src.connect(node);
    // The node must reach the speakers to keep running in some browsers; a muted gain makes it silent.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(this.ctx.destination);
    this.timer = window.setInterval(() => void this.classify(), CONFIG.sound.hopMs);
    return this.ctx;
  }

  private push(chunk: Float32Array, rate: number): void {
    // Resample in blocks whose length maps to whole 16 kHz samples, carrying the rest over.
    const joined = new Float32Array(this.pending.length + chunk.length);
    joined.set(this.pending);
    joined.set(chunk, this.pending.length);
    const ratio = rate / CONFIG.sound.sampleRate;
    const usable = Math.floor(Math.floor(joined.length / ratio) * ratio);
    const down = resample(joined.subarray(0, usable), rate, CONFIG.sound.sampleRate);
    this.pending = joined.slice(usable);
    // Keep only the newest second of 16 kHz audio.
    const n = this.ring.length;
    if (down.length >= n) {
      this.ring.set(down.subarray(down.length - n));
    } else {
      this.ring.copyWithin(0, down.length);
      this.ring.set(down, n - down.length);
    }
    this.filled = Math.min(n, this.filled + down.length);
  }

  private async classify(): Promise<void> {
    if (!this.model || this.busy || this.filled < this.ring.length) return;
    this.busy = true;
    try {
      const input = tf.tensor1d(this.ring.slice());
      const out = this.model.execute(input) as tf.Tensor[];
      const scores = await out[0].data();
      input.dispose();
      out.forEach((t) => t.dispose());
      const { cues, signal } = soundCues(scores);
      let sum = 0;
      for (const v of this.ring) sum += v * v;
      const level = Math.min(1, Math.sqrt(sum / this.ring.length) * 8);
      this.latest = { signal, level, cues, at: performance.now() };
      this.onResult?.(this.latest);
    } finally {
      this.busy = false;
    }
  }

  stop(): void {
    window.clearInterval(this.timer);
    void this.ctx?.close();
  }
}
