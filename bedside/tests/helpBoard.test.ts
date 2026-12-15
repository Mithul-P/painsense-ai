import { describe, expect, it, vi } from "vitest";
import { HelpChoice } from "../src/helpBoard";
import { Outbox } from "../src/outbox";

describe("help board", () => {
  it("asks for the place only with pain, and sends only after the extra question", () => {
    const pain = new HelpChoice();
    expect(pain.pick("send" as never)).toBe(false); // nothing chosen yet
    pain.pick("pain");
    expect(pain.step).toBe("place");
    pain.pick("belly");
    expect([pain.step, pain.need, pain.place]).toEqual(["confirm", "pain", "belly"]);
    expect(pain.pick("send")).toBe(true);

    const water = new HelpChoice();
    water.pick("water");
    expect([water.step, water.place]).toEqual(["confirm", null]);
    water.pick("again");
    expect([water.step, water.need]).toEqual(["need", null]);
  });

  it("keeps a request that did not reach the nurse station and sends the same one again", async () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    let up = false;
    const outbox = new Outbox("", null, async (url, init) => {
      sent.push(`${url} ${init.body}`);
      if (!up) throw new Error("no connection");
      return new Response("{}", { status: 201 });
    });
    outbox.request({ request_id: "r-1", patient_id: "bed-01", need: "water", place: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(outbox.delivery("r-1")).toBe("waiting");
    up = true;
    outbox.kick();
    await vi.advanceTimersByTimeAsync(10);
    expect(outbox.delivery("r-1")).toBe("delivered");
    expect(sent.length).toBeGreaterThan(1);
    expect(new Set(sent).size).toBe(1);
    expect(sent[0]).toMatch(/^\/api\/requests .*"request_id":"r-1"/);
    vi.useRealTimers();
  });
});
