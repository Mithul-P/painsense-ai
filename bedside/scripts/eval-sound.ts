// Sound check: runs the bedside's own YAMNet model over two public datasets of
// human vocal sounds and records, for every clip, the raw score of each YAMNet
// class behind our four sound cues. Only numbers are written; no audio leaves
// this machine and nothing is uploaded.
//
//   npx tsx scripts/eval-sound.ts <data folder> <output csv>
//
// The data folder holds the unpacked datasets (kept outside the repo):
//   VIVAE/full_set/*.wav                     (Holz et al., Zenodo 4066235, CC BY-NC 4.0)
//   NonverbalVocalization/<class>/*.wav      (Deeply Inc. open sample)
//
// Each clip is cut into the same 1 s windows, 0.5 s apart, that the bedside
// classifies live; a class keeps its highest score over the whole clip.

import * as tf from "@tensorflow/tfjs";
import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CONFIG } from "../src/config";
import { resample, YAMNET_CLASSES, YAMNET_NUM_CLASSES } from "../src/soundScore";
import { YAMNET_URL } from "../src/sound";

/** Reads a PCM (16/24/32-bit integer) or 32-bit float WAV file as mono samples in -1..1. */
export function readWav(buf: Buffer): { samples: Float32Array; rate: number } {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a WAV file");
  let pos = 12;
  let format = 0, channels = 0, rate = 0, bits = 0;
  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === "fmt ") {
      format = buf.readUInt16LE(body);
      channels = buf.readUInt16LE(body + 2);
      rate = buf.readUInt32LE(body + 4);
      bits = buf.readUInt16LE(body + 14);
      if (format === 0xfffe) format = buf.readUInt16LE(body + 24); // WAVE_FORMAT_EXTENSIBLE: real format in the sub-format GUID
    } else if (id === "data") {
      const bytes = bits / 8;
      const end = Math.min(body + size, buf.length);
      const frames = Math.floor((end - body) / (bytes * channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          const at = body + (i * channels + c) * bytes;
          if (format === 3 && bits === 32) sum += buf.readFloatLE(at);
          else if (bits === 16) sum += buf.readInt16LE(at) / 32768;
          else if (bits === 24) sum += buf.readIntLE(at, 3) / 8388608;
          else if (bits === 32) sum += buf.readInt32LE(at) / 2147483648;
          else throw new Error(`unsupported WAV: format ${format}, ${bits} bit`);
        }
        out[i] = sum / channels;
      }
      return { samples: out, rate };
    }
    pos = body + size + (size % 2);
  }
  throw new Error("WAV has no data chunk");
}

interface Clip {
  dataset: "vivae" | "nvv";
  file: string;
  path: string;
  label: string;
  intensity: string;
}

function listClips(root: string): Clip[] {
  const clips: Clip[] = [];
  const vivae = join(root, "VIVAE", "full_set");
  for (const f of readdirSync(vivae).filter((f) => f.endsWith(".wav"))) {
    const m = f.match(/^S\d+_([a-z]+)_([a-z]+)_\d+\.wav$/);
    if (m) clips.push({ dataset: "vivae", file: f, path: join(vivae, f), label: m[1], intensity: m[2] });
  }
  const nvv = join(root, "NonverbalVocalization");
  for (const cls of readdirSync(nvv, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const f of readdirSync(join(nvv, cls.name)).filter((f) => f.endsWith(".wav"))) {
      clips.push({ dataset: "nvv", file: f, path: join(nvv, cls.name, f), label: cls.name, intensity: "" });
    }
  }
  return clips;
}

/** Same windows as the live bedside: 1 s of 16 kHz audio every 0.5 s; short clips are padded with silence. */
function windows(audio: Float32Array): Float32Array[] {
  const n = CONFIG.sound.windowSamples;
  const hop = Math.round((CONFIG.sound.sampleRate * CONFIG.sound.hopMs) / 1000);
  if (audio.length <= n) {
    const w = new Float32Array(n);
    w.set(audio);
    return [w];
  }
  const out: Float32Array[] = [];
  for (let start = 0; start + n <= audio.length; start += hop) out.push(audio.subarray(start, start + n));
  if ((audio.length - n) % hop !== 0) out.push(audio.subarray(audio.length - n));
  return out;
}

const CLASS_COLUMNS = Object.values(YAMNET_CLASSES)
  .flat()
  .sort((a, b) => a.index - b.index);

async function main() {
  const [root, outCsv] = process.argv.slice(2);
  if (!root || !outCsv) throw new Error("usage: tsx scripts/eval-sound.ts <data folder> <output csv>");
  // Same model and maths as the phone, run on the WebAssembly backend because plain
  // JavaScript takes ~2 s per clip. The scores match the browser's to float precision.
  const wasmDir = dirname(createRequire(import.meta.url).resolve("@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm"));
  setWasmPaths(pathToFileURL(wasmDir).href + "/");
  await tf.setBackend("wasm");
  await tf.ready();
  const model = await tf.loadGraphModel(YAMNET_URL, { fromTFHub: true });
  // SOUND_LIMIT=20 runs a quick sample (spread across the list) to time the run.
  const all = listClips(root);
  const limit = Number(process.env.SOUND_LIMIT ?? 0);
  const clips = limit > 0 ? all.filter((_, i) => i % Math.ceil(all.length / limit) === 0) : all;
  console.log(`${clips.length} clips, backend ${tf.getBackend()}`);

  const header = ["dataset", "file", "label", "intensity", "seconds", ...CLASS_COLUMNS.map((c) => `c${c.index}`)];
  const rows: string[] = [header.join(",")];
  const started = Date.now();
  for (const [i, clip] of clips.entries()) {
    const { samples, rate } = readWav(readFileSync(clip.path));
    const audio = resample(samples, rate, CONFIG.sound.sampleRate);
    const best = new Float32Array(YAMNET_NUM_CLASSES);
    for (const w of windows(audio)) {
      const scores = tf.tidy(() => (model.execute(tf.tensor1d(w)) as tf.Tensor[])[0].max(0));
      const data = await scores.data();
      scores.dispose();
      for (let k = 0; k < YAMNET_NUM_CLASSES; k++) best[k] = Math.max(best[k], data[k]);
    }
    rows.push(
      [clip.dataset, clip.file, clip.label, clip.intensity, (audio.length / CONFIG.sound.sampleRate).toFixed(2), ...CLASS_COLUMNS.map((c) => best[c.index].toFixed(4))].join(","),
    );
    if ((i + 1) % 100 === 0) console.log(`${i + 1}/${clips.length}  ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
  writeFileSync(outCsv, rows.join("\n") + "\n");
  console.log(`wrote ${outCsv}`);
}

if (process.argv[1]?.includes("eval-sound")) void main();
