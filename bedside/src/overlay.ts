// Debug overlay (?debug=1): draws the face and pose landmarks over the video so you can see
// what the models see.

import { DrawingUtils, FaceLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { FaceLandmarkerResult, PoseLandmarkerResult } from "./vision";

export class Overlay {
  private ctx: CanvasRenderingContext2D;
  private draw: DrawingUtils;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    this.draw = new DrawingUtils(this.ctx);
  }

  render(video: HTMLVideoElement, face: FaceLandmarkerResult | null, pose: PoseLandmarkerResult | null): void {
    if (this.canvas.width !== video.videoWidth || this.canvas.height !== video.videoHeight) {
      this.canvas.width = video.videoWidth;
      this.canvas.height = video.videoHeight;
    }
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const lw = Math.max(1, this.canvas.width / 400);
    for (const lm of pose?.landmarks ?? []) {
      this.draw.drawConnectors(lm, PoseLandmarker.POSE_CONNECTIONS, { color: "#FFD43B", lineWidth: 2 * lw });
      this.draw.drawLandmarks(lm, { color: "#1C64F2", fillColor: "#FFD43B", radius: 2 * lw, lineWidth: lw });
    }
    for (const lm of face?.faceLandmarks ?? []) {
      this.draw.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_TESSELATION, { color: "#ffffff30", lineWidth: 0.5 });
      this.draw.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_CONTOURS, { color: "#7FB2FF", lineWidth: lw });
    }
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}
