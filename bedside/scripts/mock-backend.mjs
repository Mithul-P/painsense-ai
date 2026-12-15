// A stand-in for the real backend, for working on the bedside page alone.
// Run: npm run mock-backend   (listens on http://localhost:8000)
//
// - GET  /api/patients          -> shared/mock/patients.json
// - GET  /api/tts/prompt        -> 204 (no voice), so the page uses the browser's voice
// - POST /api/events            -> checks the body against the contract, replies 201 with an Alert
// - POST /api/alerts/{id}/confirmation -> checks the body and prints the patient's answer
// - WS   /ws/bedside/{id}       -> checks every tick against the contract and prints it
//
// Every message is validated against shared/contract.schema.json; problems are printed in red.

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { WebSocketServer } from "ws";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const root = new URL("../../shared/", import.meta.url);
const schema = JSON.parse(readFileSync(new URL("contract.schema.json", root), "utf8"));
const patients = JSON.parse(readFileSync(new URL("mock/patients.json", root), "utf8"));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(schema);
const check = (def, value) => {
  const v = ajv.getSchema(`${schema.$id}#/$defs/${def}`);
  if (!v(value)) console.log(`\x1b[31m${def} does not match the contract:\x1b[0m`, v.errors);
  return v.errors == null;
};

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const send = (res, status, body) => {
  res.writeHead(status, { ...cors, ...(body === undefined ? {} : { "Content-Type": "application/json" }) });
  res.end(body === undefined ? undefined : JSON.stringify(body));
};

const alerts = new Map();
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "OPTIONS") return send(res, 204);
  if (req.method === "GET" && url.pathname === "/api/patients") return send(res, 200, patients);
  if (req.method === "GET" && url.pathname === "/api/health")
    return send(res, 200, { ok: true, gemini: false, elevenlabs: false, firebase: false });
  if (req.method === "GET" && url.pathname === "/api/tts/prompt") return send(res, 204);
  const answered = /^\/api\/alerts\/([^/]+)\/confirmation$/.exec(url.pathname);
  if (req.method === "POST" && answered) {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const alert = alerts.get(answered[1]);
      if (!alert) return send(res, 404, { detail: "unknown alert" });
      const body = JSON.parse(raw);
      if (!check("confirmation_request", body)) return send(res, 422, { detail: "does not match the contract" });
      console.log(`\x1b[33mANSWER\x1b[0m ${answered[1]}: ${body.confirmed}`);
      alert.confirmed = body.confirmed;
      send(res, 200, alert);
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/events") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let ev;
      try {
        ev = JSON.parse(raw);
      } catch {
        return send(res, 422, { detail: "invalid JSON" });
      }
      const ok = check("pain_event", ev);
      console.log(`\x1b[33mPAIN EVENT\x1b[0m ${ok ? "(valid)" : "(INVALID)"}`, ev);
      if (!ok) return send(res, 422, { detail: "pain_event does not match the contract" });
      const patient = patients.find((p) => p.patient_id === ev.patient_id);
      const text = `Possible pain (${ev.reasons.join(", ") || "no specific cue"}) for ${ev.duration_s} seconds.`;
      const alert = alerts.get(ev.event_id) ?? {
        alert_id: ev.event_id ?? randomUUID(),
        patient_id: ev.patient_id,
        created_at: new Date().toISOString(),
        score: ev.score,
        signals: ev.signals,
        reasons: ev.reasons,
        duration_s: ev.duration_s,
        confirmed: ev.confirmed,
        explanation: text,
        explanation_local: text,
        language: patient?.language ?? "en",
        audio_url: null,
        status: "open",
        acked_at: null,
        acked_by: null,
        outcome: null,
        outcome_at: null,
      };
      alerts.set(alert.alert_id, alert);
      return send(res, 201, alert);
    });
    return;
  }
  send(res, 404, { detail: "not found" });
});

const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const m = /^\/ws\/bedside\/([^/?]+)/.exec(req.url ?? "");
  if (!m) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const id = decodeURIComponent(m[1]);
    console.log(`bedside ${id} connected`);
    ws.on("message", (data) => {
      const tick = JSON.parse(String(data));
      const ok = check("tick", tick);
      console.log(`tick ${ok ? "ok " : "BAD"} ${tick.patient_id} score=${tick.score} signals=${JSON.stringify(tick.signals)} reasons=[${tick.reasons}]`);
    });
    ws.on("close", () => console.log(`bedside ${id} disconnected`));
  });
});

const port = Number(process.env.PORT ?? 8000);
server.listen(port, () => console.log(`Mock backend on http://localhost:${port}`));
