/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

// The shared contract folder sits one level above dashboard/. We import the
// mock data and JSON schema from there instead of copying them, so the
// dashboard always demos exactly what the contract says.
const backend = process.env.VITE_BACKEND_URL || 'http://127.0.0.1:8000'
const sharedDir = fileURLToPath(new URL('../shared', import.meta.url))
// The demo page runs the bedside phone's own scoring and alert rules.
const bedsideDir = fileURLToPath(new URL('../bedside/src', import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@shared': sharedDir, '@bedside': bedsideDir },
  },
  server: {
    port: 5173,
    strictPort: true,
    // The page always talks to its own address; this forwards it to the backend. The sign-in
    // cookie needs one address. When hosted, the backend serves the page itself.
    proxy: {
      '/api': { target: backend },
      '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
    fs: { allow: ['.', sharedDir, bedsideDir] },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
})
