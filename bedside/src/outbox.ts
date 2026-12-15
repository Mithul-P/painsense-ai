// Alerts waiting to reach the backend. An alert is the one message that must never be lost, so it
// is written to the phone's storage first, sent in order, and tried again until it is delivered:
// after a Wi-Fi drop, a backend restart, or even a reload of this page.

import { CONFIG } from "./config";
import { fetchWithTimeout, nextBackoff } from "./net";
import type { CareRequest } from "./helpBoard";
import type { Answer, PainEvent } from "./types";

interface Item {
  kind: "alert" | "answer";
  alertId: string;
  path: string;
  body: unknown;
  queuedAt: number;
}

export interface OutboxState {
  /** Alerts the backend has not accepted yet. */
  waitingAlerts: number;
  /** Failed tries in a row. 0 while everything works. */
  failures: number;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const PREFIX = "painsense.outbox.";

export class Outbox {
  private items: { key: string; item: Item }[] = [];
  private rejected = new Set<string>();
  private failures = 0;
  private wait = 0;
  private sending = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastQueuedAt = 0;
  onChange: ((state: OutboxState) => void) | null = null;

  constructor(
    private base: string,
    private store: Store | null = browserStore(),
    private send: (url: string, init: RequestInit) => Promise<Response> = (url, init) =>
      fetchWithTimeout(url, init, CONFIG.network.eventTimeoutMs),
  ) {
    this.items = this.load();
    if (this.items.length) this.kick();
  }

  get state(): OutboxState {
    return { waitingAlerts: this.items.filter((x) => x.item.kind === "alert").length, failures: this.failures };
  }

  alert(event: PainEvent): void {
    this.add({ kind: "alert", alertId: event.event_id, path: "/api/events", body: event });
  }

  /** What the patient asked for on the help board. Kept and sent again exactly like an alert. */
  request(body: CareRequest): void {
    this.add({ kind: "alert", alertId: body.request_id, path: "/api/requests", body });
  }

  /** The patient's answer. Always queued after its alert, so it arrives after it. */
  answer(alertId: string, confirmed: Answer): void {
    this.add({ kind: "answer", alertId, path: `/api/alerts/${alertId}/confirmation`, body: { confirmed } });
  }

  delivery(alertId: string): "waiting" | "delivered" | "rejected" {
    if (this.rejected.has(alertId)) return "rejected";
    return this.items.some((x) => x.item.kind === "alert" && x.item.alertId === alertId) ? "waiting" : "delivered";
  }

  /** Try again now instead of waiting, e.g. because the connection just came back. */
  kick(): void {
    clearTimeout(this.timer);
    this.wait = 0;
    void this.flush();
  }

  private add(part: Omit<Item, "queuedAt">): void {
    // Strictly increasing, so the keys keep the order even within one millisecond.
    this.lastQueuedAt = Math.max(Date.now(), this.lastQueuedAt + 1);
    const item: Item = { ...part, queuedAt: this.lastQueuedAt };
    const key = `${PREFIX}${item.queuedAt}.${item.kind}.${item.alertId}`;
    this.items.push({ key, item });
    try {
      this.store?.setItem(key, JSON.stringify(item));
    } catch {
      /* storage full or blocked: it is still sent from memory */
    }
    this.changed();
    this.kick();
  }

  private load(): { key: string; item: Item }[] {
    const found: { key: string; item: Item }[] = [];
    for (let i = 0; i < (this.store?.length ?? 0); i++) {
      const key = this.store!.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      try {
        found.push({ key, item: JSON.parse(this.store!.getItem(key)!) as Item });
      } catch {
        /* unreadable entry: skip it */
      }
    }
    return found.sort((a, b) => a.item.queuedAt - b.item.queuedAt);
  }

  private async flush(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.items.length) {
        const first = this.items[0];
        if (Date.now() - first.item.queuedAt > CONFIG.network.alertMaxAgeMs) {
          console.error("Alert too old to send, dropped", first.item);
          if (first.item.kind === "alert") this.rejected.add(first.item.alertId);
          this.remove(first.key);
          continue;
        }
        if (await this.deliver(first.item)) {
          this.failures = 0;
          this.wait = 0;
          this.remove(first.key);
          continue;
        }
        this.failures++;
        this.changed();
        this.wait = nextBackoff(this.wait);
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.flush(), this.wait);
        return;
      }
    } finally {
      this.sending = false;
    }
  }

  /** True when the backend has answered for good: accepted, or rejected in a way retrying won't fix. */
  private async deliver(item: Item): Promise<boolean> {
    try {
      const res = await this.send(`${this.base}${item.path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item.body),
      });
      if (res.ok) return true;
      // 401: nobody is signed in. The alert waits here and goes out after signing in again.
      if (res.status >= 400 && res.status < 500 && ![401, 408, 429].includes(res.status)) {
        console.error(`${item.kind} rejected`, res.status, await res.text());
        if (item.kind === "alert") this.rejected.add(item.alertId);
        return true;
      }
    } catch {
      /* no connection or no answer in time: try again */
    }
    return false;
  }

  private remove(key: string): void {
    this.items = this.items.filter((x) => x.key !== key);
    this.store?.removeItem(key);
    this.changed();
  }

  private changed(): void {
    this.onChange?.(this.state);
  }
}

function browserStore(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
