// Runtime configuration from Vite env variables (see .env.example).

const raw = (import.meta.env.VITE_BACKEND_URL as string | undefined) ?? 'http://localhost:8000'

export const BACKEND_URL = (raw === '' && typeof window !== 'undefined' ? window.location.origin : raw).replace(/\/+$/, '')
export const USE_MOCK = String(import.meta.env.VITE_USE_MOCK ?? '').toLowerCase() === 'true'

/** http -> ws, https -> wss, as the contract specifies. */
export function wsUrl(path: string, base = BACKEND_URL): string {
  return base.replace(/^http/, 'ws') + path
}

/** audio_url is relative to the backend; absolute URLs pass through. */
export function backendAsset(path: string, base = BACKEND_URL): string {
  return /^https?:\/\//.test(path) ? path : base + (path.startsWith('/') ? path : `/${path}`)
}
