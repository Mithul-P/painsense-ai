import { describe, expect, it } from "vitest";
import { nextBackoff, resolveBackendUrl, wsUrlFor } from "../src/net";

describe("backend URL", () => {
  const httpPage = { protocol: "http:", origin: "http://localhost:5174" };
  const httpsPage = { protocol: "https:", origin: "https://192.168.1.20:5174" };

  it("uses VITE_BACKEND_URL normally", () => {
    expect(resolveBackendUrl("http://localhost:8000/", httpPage)).toBe("http://localhost:8000");
    expect(resolveBackendUrl("https://api.example.com", httpsPage)).toBe("https://api.example.com");
  });

  it("uses the page's own origin (dev proxy) for an http backend on an https page", () => {
    expect(resolveBackendUrl("http://localhost:8000", httpsPage)).toBe("https://192.168.1.20:5174");
  });

  it("uses the page's origin when unset", () => {
    expect(resolveBackendUrl("", httpPage)).toBe("http://localhost:5174");
    expect(resolveBackendUrl(undefined, httpPage)).toBe("http://localhost:5174");
  });

  it("builds ws/wss URLs per the contract", () => {
    expect(wsUrlFor("http://localhost:8000", "bed-01")).toBe("ws://localhost:8000/ws/bedside/bed-01");
    expect(wsUrlFor("https://x.onrender.com", "bed-02")).toBe("wss://x.onrender.com/ws/bedside/bed-02");
  });
});

describe("nextBackoff", () => {
  it("starts near 1 s, roughly doubles, and caps near 30 s", () => {
    const first = nextBackoff(0);
    expect(first).toBeGreaterThanOrEqual(800);
    expect(first).toBeLessThanOrEqual(1200);
    expect(nextBackoff(4000)).toBeGreaterThanOrEqual(6400);
    expect(nextBackoff(30_000)).toBeLessThanOrEqual(36_000);
  });
});
