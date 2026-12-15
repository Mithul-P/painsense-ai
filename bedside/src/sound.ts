// Microphone -> 16 kHz mono -> YAMNet (TensorFlow.js) -> sound cues.
// Audio is processed in memory on the phone and never sent anywhere.

import * as tf from "@tensorflow/tfjs";
import { CONFIG } from "./config";
import { heardNow, levelled, resample, soundCues } from "./soundScore";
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

export interface SoundResult {
  signal: number;
  cues: Record<SoundReason, number>;
  /** An ordinary sound, such as "Talking", or "". */
  heard: string;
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
  /** True while the patient answers by blinking: the graphics chip is then needed for the eyes. */
  paused = false;
  /** Loudest moment of the last second (0 to 1), and when the microphone last gave anything at all. */
  level = 0;
  private lastHeardAt = 0;
  latest: SoundResult = { signal: 0, cues: { groaning: 0, crying: 0, screaming: 0, heavy_breathing: 0 }, heard: "", at: 0 };
  onResult: ((r: SoundResult) => void) | null = null;

  async load(): Promise<void> {
    await tf.ready();
    this.model = await tf.loadGraphModel(YAMNET_URL, { fromTFHub: true });
    // Warm up once so the first real window isn't slow.
    tf.tidy(() => this.model!.execute(tf.zeros([CONFIG.sound.windowSamples])));
  }

  /** `ctx` must have been created in a tap, because browsers keep the sound off until then. */
  async start(stream: MediaStream, ctx: AudioContext): Promise<void> {
    this.ctx = ctx;
    // Asking for the microphone can pause the sound on some phones.
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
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
    this.lastHeardAt = performance.now();
    this.timer = window.setInterval(() => void this.classify(), CONFIG.sound.hopMs);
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
    if (!this.model || this.busy || this.paused || this.filled < this.ring.length) return;
    this.busy = true;
    this.level = this.ring.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0);
    if (this.level >= CONFIG.sound.mutedPeak) this.lastHeardAt = performance.now();
    try {
      const input = tf.tensor1d(levelled(this.ring).slice());
      const out = this.model.execute(input) as tf.Tensor[];
      const scores = await out[0].data();
      input.dispose();
      out.forEach((t) => t.dispose());
      const { cues, signal } = soundCues(scores);
      this.latest = { signal, cues, heard: heardNow(scores), at: performance.now() };
      this.onResult?.(this.latest);
    } catch (err) {
      console.warn("This second of sound could not be checked", err);
    } finally {
      this.busy = false;
    }
  }

  /** True when nothing at all came from the microphone for a while: muted, or the wrong one. */
  muted(now: number): boolean {
    return this.latest.at > 0 && now - this.lastHeardAt > CONFIG.sound.mutedAfterMs;
  }

  stop(): void {
    window.clearInterval(this.timer);
    void this.ctx?.close();
    this.ctx = null;
    this.filled = 0;
  }
}
