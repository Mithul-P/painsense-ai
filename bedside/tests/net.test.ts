import { describe, expect, it } from "vitest";
import { nextBackoff, parseHelpComing, resolveBackendUrl, wsUrlFor, newPatientId } from "../src/net";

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

describe("parseHelpComing", () => {
  const good = {
    type: "help_coming",
    patient_id: "bed-01",
    alert_id: "a1",
    acked_by: "Nurse Priya",
    language: "ta",
    text: "உதவி வருகிறது. Nurse Priya வந்துகொண்டிருக்கிறார்.",
    audio_url: null,
    ts: "2026-12-15T21:05:02.000Z",
  };
  it("accepts a help_coming message", () => {
    expect(parseHelpComing(JSON.stringify(good))?.acked_by).toBe("Nurse Priya");
  });
  it("ignores other messages and junk", () => {
    expect(parseHelpComing("not json")).toBeNull();
    expect(parseHelpComing(JSON.stringify({ ...good, type: "tick" }))).toBeNull();
    expect(parseHelpComing(JSON.stringify({ ...good, language: "fr" }))).toBeNull();
    expect(parseHelpComing(JSON.stringify({ ...good, text: "" }))).toBeNull();
  });
});

describe("newPatientId", () => {
  it("makes a backend-safe id from the name", () => {
    expect(newPatientId("Meena K. (Ward 2)", [])).toBe("p-meena-k-ward-2");
  });
  it("adds a number when the id is taken", () => {
    expect(newPatientId("Meena K", ["p-meena-k", "p-meena-k-2"])).toBe("p-meena-k-3");
  });
  it("handles names with no Latin letters", () => {
    expect(newPatientId("மீனா", [])).toMatch(/^[a-z0-9-]{1,32}$/);
  });
});
