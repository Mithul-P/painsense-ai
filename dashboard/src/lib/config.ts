// Runtime configuration from Vite env variables (see .env.example).

/** The page and the backend always share one address: the sign-in cookie needs that. */
export const BACKEND_URL = window.location.origin
export const USE_MOCK = String(import.meta.env.VITE_USE_MOCK ?? '').toLowerCase() === 'true'

/** http -> ws, https -> wss, as the contract specifies. */
export function wsUrl(path: string, base = BACKEND_URL): string {
  return base.replace(/^http/, 'ws') + path
}

/** audio_url is relative to the backend; absolute URLs pass through. */
export function backendAsset(path: string, base = BACKEND_URL): string {
  return /^https?:\/\//.test(path) ? path : base + (path.startsWith('/') ? path : `/${path}`)
}
