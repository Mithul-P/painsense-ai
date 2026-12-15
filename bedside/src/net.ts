// Everything that talks to the backend. The page must keep scoring when the backend is down,
// so every call here fails quietly and reports "offline" instead of throwing.

import { CONFIG } from "./config";
import mockPatients from "./data/patients.json";
import type { HelpComing, PainEvent, Patient, Tick } from "./types";

/**
 * Where the backend is. Uses VITE_BACKEND_URL, except when the page is on https and the backend
 * is plain http (a phone using `npm run dev:https`): browsers block that ("mixed content"), so the
 * page talks to its own origin and the Vite dev server forwards /api and /ws to the backend.
 */
export function resolveBackendUrl(envUrl: string | undefined, page: { protocol: string; origin: string }): string {
  const url = (envUrl ?? "").trim().replace(/\/+$/, "");
  if (!url) return page.origin;
  if (page.protocol === "https:" && url.startsWith("http:")) return page.origin;
  return url;
}

export const wsUrlFor = (base: string, patientId: string): string =>
  `${base.replace(/^http/, "ws")}/ws/bedside/${encodeURIComponent(patientId)}`;

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 4000): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Patient list from the backend, or the bundled copy of shared/mock/patients.json. */
export async function loadPatients(base: string): Promise<{ patients: Patient[]; fromBackend: boolean }> {
  try {
    const res = await fetchWithTimeout(`${base}/api/patients`);
    if (res.ok) return { patients: (await res.json()) as Patient[], fromBackend: true };
  } catch {
    /* offline: fall through */
  }
  return { patients: mockPatients as Patient[], fromBackend: false };
}

/** Saves a new patient on the backend (which also shows it on every dashboard). Null if that failed. */
export async function createPatient(base: string, patient: Patient): Promise<Patient | null> {
  try {
    const res = await fetchWithTimeout(`${base}/api/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patient),
    });
    return res.ok ? ((await res.json()) as Patient) : null;
  } catch {
    return null;
  }
}

/** A patient_id the backend accepts (lowercase letters, digits, dashes, up to 32), not already used. */
export function newPatientId(name: string, taken: readonly string[]): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20) || "patient";
  let id = `p-${slug}`;
  for (let n = 2; taken.includes(id); n++) id = `p-${slug}-${n}`;
  return id;
}

/** The spoken question as audio bytes, or null when the backend has no voice (204) or is down. */
export async function fetchPromptAudio(base: string, patientId: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetchWithTimeout(
      `${base}/api/tts/prompt?patient_id=${encodeURIComponent(patientId)}`,
      {},
      CONFIG.network.promptTimeoutMs,
    );
    if (res.status !== 200) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

/** Sends a pain event, retrying with growing waits. Resolves true once the backend accepted it. */
export async function postPainEvent(base: string, event: PainEvent, onRetry?: (attempt: number) => void): Promise<boolean> {
  let wait: number = CONFIG.network.reconnectMinMs;
  for (let attempt = 0; attempt <= CONFIG.network.eventRetries; attempt++) {
    try {
      const res = await fetchWithTimeout(`${base}/api/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(event),
      });
      if (res.ok) return true;
      // 4xx means the backend rejected the message itself; retrying won't help.
      if (res.status >= 400 && res.status < 500) {
        console.error("Pain event rejected", res.status, await res.text());
        return false;
      }
    } catch {
      /* network error: retry */
    }
    if (attempt < CONFIG.network.eventRetries) {
      onRetry?.(attempt + 1);
      await new Promise((r) => setTimeout(r, wait));
      wait = Math.min(wait * 2, CONFIG.network.reconnectMaxMs);
    }
  }
  return false;
}

/** Next reconnect wait: doubles each time up to the max, with a little randomness so many
 *  phones don't all reconnect at the same instant after a backend restart. */
export function nextBackoff(previousMs: number, cfg = CONFIG.network): number {
  const doubled = previousMs <= 0 ? cfg.reconnectMinMs : Math.min(previousMs * 2, cfg.reconnectMaxMs);
  return Math.round(doubled * (0.8 + Math.random() * 0.4));
}

/** Keeps a WebSocket open to /ws/bedside/{patient_id}, reconnecting with backoff when it drops. */
/** Returns the message if it is a well-formed help_coming, otherwise null (anything else is ignored). */
export function parseHelpComing(data: unknown): HelpComing | null {
  if (typeof data !== "string") return null;
  try {
    const m = JSON.parse(data) as Partial<HelpComing>;
    if (m.type !== "help_coming" || typeof m.text !== "string" || !m.text) return null;
    if (m.language !== "en" && m.language !== "ta" && m.language !== "hi") return null;
    return m as HelpComing;
  } catch {
    return null;
  }
}

export class TickSocket {
  private ws: WebSocket | null = null;
  private backoff = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  online = false;
  onStatus: ((online: boolean) => void) | null = null;
  /** The backend says a caregiver acknowledged the alert and is coming. */
  onHelpComing: ((m: HelpComing) => void) | null = null;

  constructor(private url: string) {}

  connect(): void {
    if (this.stopped) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 0;
      this.setOnline(true);
    };
    ws.onclose = () => {
      this.setOnline(false);
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
    ws.onmessage = (e) => {
      const m = parseHelpComing(e.data);
      if (m) this.onHelpComing?.(m);
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.backoff = nextBackoff(this.backoff);
    this.timer = setTimeout(() => this.connect(), this.backoff);
  }

  private setOnline(v: boolean): void {
    if (this.online !== v) {
      this.online = v;
      this.onStatus?.(v);
    }
  }

  /** Sends a tick if connected; otherwise drops it (ticks are live-only, the backend stores none). */
  send(tick: Tick): boolean {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(tick));
      return true;
    }
    return false;
  }

  close(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.ws?.close();
  }
}
