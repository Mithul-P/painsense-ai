// Checks that what the bedside sends matches shared/contract.schema.json, read fresh at test time
// so a change to the shared contract immediately shows up here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { buildPainEvent, buildTick } from "../src/messages";
import mockPatients from "../src/data/patients.json";

const schemaPath = fileURLToPath(new URL("../../shared/contract.schema.json", import.meta.url));
const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(schema);
const validator = (def: string) => ajv.getSchema(`${schema.$id}#/$defs/${def}`)!;

function expectValid(def: string, value: unknown) {
  const validate = validator(def);
  const ok = validate(value);
  expect(validate.errors ?? []).toEqual([]);
  expect(ok).toBe(true);
}

const at = new Date("2026-12-15T21:04:05.123Z");

describe("contract: tick", () => {
  it("can say what the phone cannot see or hear", () => {
    const available = { face: false, body: true, sound: true };
    const tick = buildTick("bed-01", at, 0, { face: 0, body: 0, sound: 0 }, [], available);
    expect(tick.available).toEqual(available);
    expectValid("tick", tick);
    expect(validator("tick")({ ...tick, available: { face: false } })).toBe(false);
  });

  it("a normal tick is valid", () => {
    expectValid("tick", buildTick("bed-01", at, 6.44, { face: 0.7234, body: 0.35, sound: 0.8 }, ["brow_lowering", "groaning"]));
  });
  it("is clamped and rounded into range", () => {
    const tick = buildTick("bed-01", at, 12.345, { face: 1.3, body: -0.1, sound: 0.333333 }, []);
    expect(tick.score).toBe(10);
    expect(tick.signals).toEqual({ face: 1, body: 0, sound: 0.33 });
    expectValid("tick", tick);
  });
  it("the schema rejects an extra field (so the test can actually fail)", () => {
    expect(validator("tick")({ ...buildTick("bed-01", at, 1, { face: 0, body: 0, sound: 0 }, []), extra: 1 })).toBe(false);
  });
});

const ID = "6f1c2a9e-1c1b-4c55-9a35-0f0f3b1d2e11";

describe("contract: pain_event", () => {
  it("a pending event is valid: the nurse is called before the patient has answered", () => {
    expectValid("pain_event", buildPainEvent(ID, "bed-01", at, 7.1, { face: 0.78, body: 0.4, sound: 0.85 }, ["groaning"], 5, "pending"));
    expectValid("pain_event", buildPainEvent(crypto.randomUUID(), "bed-01", at, 7.1, { face: 0, body: 0, sound: 0 }, [], 5, "pending"));
  });
  it("a confirmed event is valid", () => {
    expectValid(
      "pain_event",
      buildPainEvent(ID, "bed-01", at, 7.1, { face: 0.78, body: 0.4, sound: 0.85 }, ["brow_lowering", "eye_tightening", "groaning"], 12.4, "yes"),
    );
  });
  it("a no_response event is valid and duration is whole seconds", () => {
    const ev = buildPainEvent(ID, "bed-03", at, 6.0, { face: 0.5, body: 0.2, sound: 0.6 }, [], 18.6, "no_response");
    expect(ev.duration_s).toBe(19);
    expectValid("pain_event", ev);
  });
});

describe("contract: bundled patients", () => {
  it("the copy of shared/mock/patients.json is valid", () => {
    for (const p of mockPatients) expectValid("patient", p);
  });
});
