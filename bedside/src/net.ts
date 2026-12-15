// Everything that talks to the backend. The page must keep scoring when the backend is down,
// so every call here fails quietly and reports "offline" instead of throwing.

import { CONFIG } from "./config";
import type { PainEvent, Patient, Tick } from "./types";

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

/** Patient list from the authenticated backend; never substitutes mock patients. */
export async function loadPatients(base: string): Promise<{ patients: Patient[]; fromBackend: boolean }> {
  try {
    const res = await fetchWithTimeout(`${base}/api/patients`);
    if (res.ok) return { patients: (await res.json()) as Patient[], fromBackend: true };
  } catch {
    /* offline: fall through */
  }
  return { patients: [], fromBackend: false };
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
export async function postPainEvent(base: string, event: PainEvent, onRetry?: (attempt: number) => void, observationId?: string): Promise<boolean> {
  let wait: number = CONFIG.network.reconnectMinMs;
  for (let attempt = 0; attempt <= CONFIG.network.eventRetries; attempt++) {
    try {
      const res = await fetchWithTimeout(`${base}/api/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(observationId ? {"Idempotency-Key":observationId} : {}) },
        body: JSON.stringify(event),
      }, 12000);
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
export class TickSocket {
  private ws: WebSocket | null = null;
  private backoff = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  online = false;
  onStatus: ((online: boolean) => void) | null = null;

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


export async function submitConfirmation(base:string, observationId:string, confirmed:"yes"|"no_response"):Promise<boolean> {
  for(let attempt=0;attempt<3;attempt++){
    try {
      const res=await fetchWithTimeout(base+"/api/events/"+encodeURIComponent(observationId)+"/confirmation",
        {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({confirmed})},8000);
      if(res.ok)return true;
      if(res.status>=400 && res.status<500)return false;
    } catch { /* retry transient failures */ }
    await new Promise(r=>setTimeout(r,1000*(attempt+1)));
  }
  return false;
}


export interface CareReceipt {
  alert_id: string;
  created_at: string;
  status: "open" | "acked";
  acked_at: string | null;
  acked_by: string | null;
}

/** null = no persisted request yet; undefined = connection unavailable. */
export async function fetchCareReceipt(base:string, patientId:string, alertId?:string):Promise<CareReceipt|null|undefined> {
  try {
    const path=base+"/api/patients/"+encodeURIComponent(patientId)+"/care-receipt"+(alertId?"?alert_id="+encodeURIComponent(alertId):"");
    const res=await fetchWithTimeout(path,{credentials:"same-origin",cache:"no-store"});
    if(!res.ok)return undefined;
    return await res.json() as CareReceipt|null;
  } catch {return undefined;}
}
