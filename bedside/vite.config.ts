import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";
import basicSsl from "@vitejs/plugin-basic-ssl";

// `npm run dev`        -> http://localhost:5174 (laptop webcam is fine over plain http on localhost)
// `npm run dev:https`  -> https://<your-laptop-ip>:5174 with a self-signed certificate,
//                         because phone browsers only allow the camera on https pages.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // The dev server forwards /api and /ws to the backend. The page uses this when it is
  // opened over https (a phone), because an https page may not talk to an http backend.
  const backend = env.VITE_BACKEND_URL || "http://localhost:8000";
  return {
    plugins: mode === "https" ? [basicSsl()] : [],
    server: {
      port: 5174,
      strictPort: true,
      proxy: {
        "/api": { target: backend, changeOrigin: true },
        "/ws": { target: backend.replace(/^http/, "ws"), ws: true, changeOrigin: true },
      },
    },
    preview: { port: 5174 },
    // TensorFlow.js alone is ~1 MB. The page loads it once and caches it, so one big file is fine.
    build: { chunkSizeWarningLimit: 1600 },
    test: { environment: "node" },
  };
});
