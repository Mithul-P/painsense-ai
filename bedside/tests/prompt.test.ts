import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAudio } from "../src/net";
import { atMost } from "../src/util";

// If asking the patient gets stuck, the phone never goes back to watching.
describe("asking the patient never gets stuck", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gives up on a voice clip that stops halfway through the download", async () => {
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) =>
      Promise.resolve({
        status: 200,
        arrayBuffer: () => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))),
      }),
    );
    expect(await fetchAudio("/clip", 20)).toBeNull();
  });

  it("stops waiting after the limit, and treats a failure as finished", async () => {
    await atMost(new Promise(() => {}), 20);
    await atMost(Promise.reject(new Error("no sound")), 60_000);
    await atMost(Promise.resolve("played"), 60_000);
  });
});
