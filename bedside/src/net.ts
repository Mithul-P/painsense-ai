// Everything that talks to the backend. The page must keep scoring when the backend is down,
// so every call here fails quietly and reports "offline" instead of throwing.

import { CONFIG } from "./config";
import type { HelpComing, Patient, Tick } from "./types";

// The page and the backend always share one address: the Vite dev server forwards /api and /ws
// (vite.config.ts), and when hosted the backend serves this page. The sign-in cookie needs that,
// and so does a phone, because an https page may not talk to an http backend.

export const wsUrlFor = (base: string, patientId: string): string =>
  `${base.replace(/^http/, "ws")}/ws/bedside/${encodeURIComponent(patientId)}`;

export async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 4000): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface Session {
  state: "in" | "out" | "offline";
  name: string;
  /** The patient's own sign-in: this phone may watch only that patient. */
  isPatient: boolean;
}

/** Who is signed in on this phone. "in" with an empty name means the backend asks nobody to sign in. */
export async function getSession(base: string): Promise<Session> {
  try {
    const res = await fetchWithTimeout(`${base}/api/auth/me`);
    if (res.ok) {
      const user = (await res.json()) as { name: string; role?: string };
      return { state: "in", name: user.name, isPatient: user.role === "patient" };
    }
    if (res.status === 401) return { state: "out", name: "", isPatient: false };
  } catch {
    /* offline: fall through */
  }
  return { state: "offline", name: "", isPatient: false };
}

/** Signs in. Returns what went wrong, or null when it worked. */
export async function signIn(base: string, email: string, password: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(
      `${base}/api/auth/login`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) },
      10_000,
    );
    if (res.ok) return null;
    const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
    return typeof body.detail === "string" ? body.detail : "Check the email and the password.";
  } catch {
    return "The nurse station is not reachable. Try again.";
  }
}

export const signOut = (base: string): Promise<Response> => fetchWithTimeout(`${base}/api/auth/logout`, { method: "POST" });

/** The ward's patients, or null when the backend is not reachable. Never sample patients: a phone
 *  that seems to watch somebody who does not exist is dangerous. */
export async function loadPatients(base: string): Promise<Patient[] | null> {
  try {
    const res = await fetchWithTimeout(`${base}/api/patients`);
    if (res.ok) return (await res.json()) as Patient[];
  } catch {
    /* offline: fall through */
  }
  return null;
}

/** A voice clip as audio bytes, or null when there is none (204) or the backend is down. The time
 *  limit covers the whole download, so a connection that stalls halfway cannot hold up the phone. */
export async function fetchAudio(url: string, timeoutMs: number = CONFIG.network.promptTimeoutMs): Promise<ArrayBuffer | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (res.status !== 200) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The spoken question for this patient. */
export const fetchPromptAudio = (base: string, patientId: string): Promise<ArrayBuffer | null> =>
  fetchAudio(`${base}/api/tts/prompt?patient_id=${encodeURIComponent(patientId)}`);

/** Next reconnect wait: doubles each time up to the max, with a little randomness so many
 *  phones don't all reconnect at the same instant after a backend restart. */
export function nextBackoff(previousMs: number, cfg = CONFIG.network): number {
  const doubled = previousMs <= 0 ? cfg.reconnectMinMs : Math.min(previousMs * 2, cfg.reconnectMaxMs);
  return Math.round(doubled * (0.8 + Math.random() * 0.4));
}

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

/** The backend closes the connection with this code when nobody is signed in (any more). */
const CLOSE_SIGN_IN = 4401;

/** Keeps a WebSocket open to /ws/bedside/{patient_id}, reconnecting with backoff when it drops. */
export class TickSocket {
  private ws: WebSocket | null = null;
  private backoff = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  online = false;
  onStatus: ((online: boolean) => void) | null = null;
  /** The backend says a caregiver acknowledged the alert and is coming. */
  onHelpComing: ((m: HelpComing) => void) | null = null;

  /** Nobody is signed in on this phone any more. It keeps trying, so signing in again is enough. */
  onSignedOut: (() => void) | null = null;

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
    ws.onclose = (e) => {
      this.setOnline(false);
      if (e.code === CLOSE_SIGN_IN) this.onSignedOut?.();
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
    ws.onmessage = (e) => {
      const m = parseHelpComing(e.data);
      if (m) this.onHelpComing?.(m);
    };
  }

  /** Try now instead of waiting. */
  retry(): void {
    this.backoff = 0;
    clearTimeout(this.timer);
    if (!this.online) this.connect();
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
