// Loads MediaPipe Face Landmarker and Pose Landmarker and runs them on video frames.
// Everything runs in the browser (WebAssembly + GPU); no image ever leaves the phone.

import {
  FaceLandmarker,
  FilesetResolver,
  PoseLandmarker,
  type FaceLandmarkerResult,
  type PoseLandmarkerResult,
} from "@mediapipe/tasks-vision";
import type { Blendshapes } from "./faceScore";

// The WebAssembly runtime must match the installed npm package version.
const MEDIAPIPE_VERSION = "1.4.0";
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task";
const POSE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task";

export interface Vision {
  face: FaceLandmarker;
  pose: PoseLandmarker;
  delegate: "GPU" | "CPU";
}

async function create<T>(make: (delegate: "GPU" | "CPU") => Promise<T>): Promise<{ task: T; delegate: "GPU" | "CPU" }> {
  try {
    return { task: await make("GPU"), delegate: "GPU" };
  } catch (err) {
    // Some phones/browsers have no usable WebGL2; the CPU path is slower but works.
    console.warn("GPU delegate failed, falling back to CPU", err);
    return { task: await make("CPU"), delegate: "CPU" };
  }
}

export async function loadVision(): Promise<Vision> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
  const face = await create((delegate) =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: FACE_MODEL, delegate },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: true,
    }),
  );
  const pose = await create((delegate) =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: POSE_MODEL, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
    }),
  );
  return { face: face.task, pose: pose.task, delegate: face.delegate };
}

/** Turns the Face Landmarker's blendshape list into a { name: score } map. */
export function blendshapeMap(result: FaceLandmarkerResult): Blendshapes | null {
  const cats = result.faceBlendshapes?.[0]?.categories;
  if (!cats) return null;
  const map: Blendshapes = {};
  for (const c of cats) map[c.categoryName] = c.score;
  return map;
}

export type { FaceLandmarkerResult, PoseLandmarkerResult };
