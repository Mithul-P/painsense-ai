/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

// The shared contract folder sits one level above dashboard/. We import the
// mock data and JSON schema from there instead of copying them, so the
// dashboard always demos exactly what the contract says.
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
    fs: { allow: ['.', sharedDir, bedsideDir] },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
})
