import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPainEvent } from "../src/messages";
import { Outbox } from "../src/outbox";

class FakeStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

const ID = "6f1c2a9e-1c1b-4c55-9a35-0f0f3b1d2e11";
const event = (id = ID) => buildPainEvent(id, "bed-01", new Date(), 7, { face: 0.8, body: 0, sound: 0 }, ["brow_lowering"], 5, "pending");
const ok = () => new Response("{}", { status: 201 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Outbox", () => {
  it("sends the alert, then the answer, in that order", async () => {
    const urls: string[] = [];
    const store = new FakeStorage();
    const box = new Outbox("http://b", store, async (url) => (urls.push(url), ok()));
    box.alert(event());
    box.answer(ID, "yes");
    await vi.runAllTimersAsync();
    expect(urls).toEqual(["http://b/api/events", `http://b/api/alerts/${ID}/confirmation`]);
    expect(box.delivery(ID)).toBe("delivered");
    expect(store.length).toBe(0);
  });

  it("keeps trying for as long as the backend is down", async () => {
    let up = false;
    let tries = 0;
    const box = new Outbox("", new FakeStorage(), async () => {
      tries++;
      if (!up) throw new TypeError("network");
      return ok();
    });
    box.alert(event());
    await vi.advanceTimersByTimeAsync(5 * 60_000); // the old code gave up after 31 s
    expect(tries).toBeGreaterThan(8);
    expect(box.delivery(ID)).toBe("waiting");
    expect(box.state).toMatchObject({ waitingAlerts: 1 });
    expect(box.state.failures).toBeGreaterThan(0);

    up = true;
    box.kick(); // what the page does when the connection comes back
    await vi.advanceTimersByTimeAsync(0);
    expect(box.delivery(ID)).toBe("delivered");
    expect(box.state).toEqual({ waitingAlerts: 0, failures: 0 });
  });

  it("an alert survives a page reload", async () => {
    const store = new FakeStorage();
    const before = new Outbox("", store, async () => new Response("", { status: 503 }));
    before.alert(event());
    await vi.advanceTimersByTimeAsync(0);
    expect(store.length).toBe(1);

    const bodies: string[] = [];
    const after = new Outbox("", store, async (_url, init) => (bodies.push(String(init.body)), ok()));
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(bodies[0]).event_id).toBe(ID);
    expect(after.state.waitingAlerts).toBe(0);
    expect(store.length).toBe(0);
  });

  it("does not repeat a message the backend rejected, and says so", async () => {
    let tries = 0;
    const box = new Outbox("", new FakeStorage(), async () => (tries++, new Response("no such patient", { status: 404 })));
    box.alert(event());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tries).toBe(1);
    expect(box.delivery(ID)).toBe("rejected");
  });

  it("drops an alert that is more than an hour old", async () => {
    const store = new FakeStorage();
    new Outbox("", store, async () => new Response("", { status: 503 })).alert(event());
    await vi.advanceTimersByTimeAsync(0);
    vi.clearAllTimers();
    vi.setSystemTime(Date.now() + 61 * 60_000);
    const send = vi.fn(async () => ok());
    new Outbox("", store, send);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).not.toHaveBeenCalled();
    expect(store.length).toBe(0);
  });

  it("still sends when the browser blocks storage", async () => {
    const send = vi.fn(async () => ok());
    const box = new Outbox("", null, send);
    box.alert(event());
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
